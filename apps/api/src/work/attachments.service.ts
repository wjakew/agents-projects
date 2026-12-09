import { attachments, type Db, notes, principals, projects, tasks, uuidv7 } from '@ap/db';
import {
  type AttachmentDto,
  type AttachmentOwner,
  INLINE_IMAGE_TYPES,
  MAX_ATTACHMENT_BYTES,
} from '@ap/shared';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, type Scoped } from './access';
import { asRef, iso, pref } from './common';
import { isDraft } from './drafts.service';
import { StorageService } from './storage.service';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

interface Owner extends Scoped {
  id: string;
  createdBy: string | null;
}

/** Typ obiektu w macierzy uprawnień agenta dla właściciela pliku. */
const OWNER_RESOURCE = { project: 'projects', task: 'tasks', note: 'notes' } as const;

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
        .select({
          id: projects.id,
          createdBy: projects.createdBy,
          projectId: projects.id,
          leadId: projects.leadId,
        })
        .from(projects)
        .where(and(eq(projects.key, k), isNull(projects.deletedAt)));
    } else {
      const t = type === 'task' ? tasks : notes;
      [row] = await this.db
        .select({ id: t.id, createdBy: t.createdBy, projectId: t.projectId, leadId: projects.leadId })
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

  async upload(user: Actor, type: AttachmentOwner, key: string, file: UploadedFile | undefined) {
    assertCan(user, 'files', 'create');
    assertCan(user, OWNER_RESOURCE[type], 'read');
    // Tryb draft: każda zmiana wymaga akceptacji człowieka, a pliku nie da się zapisać jako propozycji.
    if (isDraft(user))
      throw new ForbiddenException('Agent w trybie draft nie dodaje plików. Poproś człowieka o tę zmianę.');
    if (!file) throw new BadRequestException('Dołącz plik w polu "file"');
    if (file.size > MAX_ATTACHMENT_BYTES)
      throw new PayloadTooLargeException('Plik jest za duży (limit 25 MB)');
    if (file.size === 0) throw new BadRequestException('Plik jest pusty');
    const owner = await this.resolveOwner(type, key);
    assertInScope(user, owner, 'Nie znaleziono obiektu, do którego dodajesz plik');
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
        projectId: owner.projectId,
        data: { attachmentId: id, fileName, size: file.size },
      });
    });
    return (await this.listFor(type, [owner.id])).get(owner.id)!.find((a) => a.id === id)!;
  }

  async content(actor: Actor, id: string) {
    assertCan(actor, 'files', 'read');
    const [a] = await this.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)));
    if (!a) throw new NotFoundException('Nie znaleziono pliku');
    if (actor.kind === 'agent') {
      assertCan(actor, OWNER_RESOURCE[a.ownerType], 'read');
      assertInScope(actor, await this.ownerScope(a.ownerType, a.ownerId), 'Nie znaleziono pliku');
    }
    return { meta: a, obj: await this.storage.get(a.storageKey) };
  }

  async remove(user: Actor, id: string) {
    const [a] = await this.db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.deletedAt)));
    if (!a) throw new NotFoundException('Nie znaleziono pliku');
    const scope = await this.ownerScope(a.ownerType, a.ownerId);
    assertInScope(user, scope, 'Nie znaleziono pliku');
    assertCanDelete(user, 'files', { createdBy: a.uploadedBy, leadId: scope.leadId });
    if (isDraft(user))
      throw new ForbiddenException('Agent w trybie draft nie usuwa plików. Poproś człowieka o tę zmianę.');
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
        projectId: scope.projectId,
        data: { attachmentId: id, fileName: a.fileName },
      });
    });
  }

  /** Projekt i lider właściciela pliku: do zakresu agenta i prawa usuwania. */
  async ownerScope(type: AttachmentOwner, ownerId: string): Promise<Scoped> {
    if (type === 'project') {
      const [p] = await this.db.select({ l: projects.leadId }).from(projects).where(eq(projects.id, ownerId));
      return { projectId: ownerId, leadId: p?.l ?? null };
    }
    const t = type === 'task' ? tasks : notes;
    const [r] = await this.db
      .select({ p: t.projectId, l: projects.leadId })
      .from(t)
      .leftJoin(projects, eq(projects.id, t.projectId))
      .where(eq(t.id, ownerId));
    return { projectId: r?.p ?? null, leadId: r?.l ?? null };
  }
}
