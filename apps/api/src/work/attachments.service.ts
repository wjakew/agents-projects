import { attachments, type Db, notes, principals, projects, tasks, uuidv7 } from '@ap/db';
import {
  type AttachmentDto,
  type AttachmentOwner,
  INLINE_IMAGE_TYPES,
  MAX_ATTACHMENT_BYTES,
} from '@ap/shared';
import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { asRef, assertCanDelete, assertCanWrite, iso, pref } from './common';
import { StorageService } from './storage.service';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

interface Owner {
  id: string;
  createdBy: string | null;
  leadId: string | null;
}

/** Nazwa pliku bez ścieżek i znaków sterujących. */
export function safeFileName(raw: string): string {
  // Multer (busboy) dekoduje nazwę jako latin1; przeglądarki wysyłają UTF-8.
  const utf8 = Buffer.from(raw, 'latin1').toString('utf8');
  const name = /[\x80-\xff]/.test(raw) && !utf8.includes('\uFFFD') ? utf8 : raw;
  const base = name.split(/[\\/]/).pop() ?? 'plik';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: usuwamy znaki sterujące z nazwy pliku
  const clean = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  return (clean || 'plik').slice(0, 200);
}

@Injectable()
export class AttachmentsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  /** Właściciel po kluczu (WEB, WEB-12, T-3, N-8) razem z liderem projektu do sprawdzania uprawnień. */
  async resolveOwner(type: AttachmentOwner, key: string): Promise<Owner> {
    const k = key.toUpperCase();
    let row: Owner | undefined;
    if (type === 'project') {
      [row] = await this.db
        .select({ id: projects.id, createdBy: projects.createdBy, leadId: projects.leadId })
        .from(projects)
        .where(and(eq(projects.key, k), isNull(projects.deletedAt)));
    } else {
      const t = type === 'task' ? tasks : notes;
      [row] = await this.db
        .select({ id: t.id, createdBy: t.createdBy, leadId: projects.leadId })
        .from(t)
        .leftJoin(projects, eq(projects.id, t.projectId))
        .where(and(eq(t.key, k), isNull(t.deletedAt), isNull(projects.deletedAt)));
    }
    if (!row) throw new NotFoundException('Nie znaleziono obiektu, do którego dodajesz plik');
    return row;
  }

  async listFor(type: AttachmentOwner, ownerIds: string[]): Promise<Map<string, AttachmentDto[]>> {
    const out = new Map<string, AttachmentDto[]>();
    if (!ownerIds.length) return out;
    const rows = await this.db
      .select({
        id: attachments.id,
        ownerId: attachments.ownerId,
        fileName: attachments.fileName,
        mime: attachments.mime,
        size: attachments.size,
        createdAt: attachments.createdAt,
        uploadedBy: pref(principals),
      })
      .from(attachments)
      .leftJoin(principals, eq(principals.id, attachments.uploadedBy))
      .where(
        and(
          eq(attachments.ownerType, type),
          inArray(attachments.ownerId, ownerIds),
          isNull(attachments.deletedAt),
        ),
      )
      .orderBy(asc(attachments.createdAt));
    for (const r of rows) {
      const list = out.get(r.ownerId) ?? [];
      list.push(this.toDto(r));
      out.set(r.ownerId, list);
    }
    return out;
  }

  private toDto(r: {
    id: string;
    fileName: string;
    mime: string;
    size: number;
    createdAt: Date;
    uploadedBy: AttachmentDto['uploadedBy'];
  }): AttachmentDto {
    return {
      id: r.id,
      fileName: r.fileName,
      mime: r.mime,
      size: r.size,
      isImage: INLINE_IMAGE_TYPES.includes(r.mime),
      url: `/api/v1/attachments/${r.id}/content`,
      uploadedBy: asRef(r.uploadedBy),
      createdAt: iso(r.createdAt),
    };
  }

  async upload(user: AuthUser, type: AttachmentOwner, key: string, file: UploadedFile | undefined) {
    assertCanWrite(user);
    if (!file) throw new BadRequestException('Dołącz plik w polu "file"');
    if (file.size > MAX_ATTACHMENT_BYTES)
      throw new PayloadTooLargeException('Plik jest za duży (limit 25 MB)');
    if (file.size === 0) throw new BadRequestException('Plik jest pusty');
    const owner = await this.resolveOwner(type, key);
    const fileName = safeFileName(file.originalname);
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(file.mimetype)
      ? file.mimetype.toLowerCase()
      : 'application/octet-stream';
    const id = uuidv7();
    const storageKey = `${type}/${owner.id}/${id}`;
    await this.storage.put(storageKey, file.buffer, mime);
    await this.db.transaction(async (tx) => {
      await tx.insert(attachments).values({
        id,
        ownerType: type,
        ownerId: owner.id,
        fileName,
        mime,
        size: file.size,
        storageKey,
        uploadedBy: user.id,
      });
      await this.audit.record(tx, {
        type: 'attachment.added',
        actorId: user.id,
        objectType: type,
        objectId: owner.id,
        data: { attachmentId: id, fileName, size: file.size },
      });
    });
    return (await this.listFor(type, [owner.id])).get(owner.id)!.find((a) => a.id === id)!;
  }

  async content(id: string) {
    const [a] = await this.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)));
    if (!a) throw new NotFoundException('Nie znaleziono pliku');
    return { meta: a, obj: await this.storage.get(a.storageKey) };
  }

  async remove(user: AuthUser, id: string) {
    const [a] = await this.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)));
    if (!a) throw new NotFoundException('Nie znaleziono pliku');
    const leadId = await this.ownerLead(a.ownerType, a.ownerId);
    assertCanDelete(user, { createdBy: a.uploadedBy, leadId });
    await this.db.transaction(async (tx) => {
      await tx
        .update(attachments)
        .set({ deletedAt: new Date(), deletedBy: user.id })
        .where(eq(attachments.id, id));
      await this.audit.record(tx, {
        type: 'attachment.deleted',
        actorId: user.id,
        objectType: a.ownerType,
        objectId: a.ownerId,
        data: { attachmentId: id, fileName: a.fileName },
      });
    });
  }

  async ownerLead(type: AttachmentOwner, ownerId: string): Promise<string | null> {
    if (type === 'project') {
      const [p] = await this.db.select({ l: projects.leadId }).from(projects).where(eq(projects.id, ownerId));
      return p?.l ?? null;
    }
    const t = type === 'task' ? tasks : notes;
    const [r] = await this.db
      .select({ l: projects.leadId })
      .from(t)
      .leftJoin(projects, eq(projects.id, t.projectId))
      .where(eq(t.id, ownerId));
    return r?.l ?? null;
  }
}
