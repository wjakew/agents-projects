import { type Db, notes, principals, projects } from '@ap/db';
import type { CreateNoteInput, NoteDto, NoteListItemDto, NoteListQuery, UpdateNoteInput } from '@ap/shared';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, ilike, isNull, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, inScope, scopeWhere } from './access';
import { AttachmentsService } from './attachments.service';
import { asRef, iso, likeEscape, nextNumber, pref } from './common';
import { ProjectsService } from './projects.service';

const creator = alias(principals, 'creator');
const updater = alias(principals, 'updater');

/** Krótki podgląd treści bez składni markdown. */
export function excerpt(md: string, max = 160): string {
  const plain = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // znaczniki na początku linii: nagłówki, cytaty, listy, pola wyboru
    .replace(/^[ \t]*(?:#{1,6}|>+|[-*+]|\d+[.)])?[ \t]*(?:\[[ xX]\][ \t]*)?/gm, '')
    // wyróżnienia i kod w treści, bez ruszania myślników w słowach
    .replace(/(\*\*|__|\*|_|~~|`)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/^[ \t]*(?:-{3,}|\*{3,})[ \t]*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
}

@Injectable()
export class NotesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly files: AttachmentsService,
    private readonly projectsSvc: ProjectsService,
  ) {}

  private select() {
    return this.db
      .select({
        id: notes.id,
        key: notes.key,
        title: notes.title,
        body: notes.bodyMd,
        pinned: notes.pinned,
        createdAt: notes.createdAt,
        updatedAt: notes.updatedAt,
        createdById: notes.createdBy,
        projectId: notes.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        leadId: projects.leadId,
        createdBy: pref(creator),
        updatedBy: pref(updater),
      })
      .from(notes)
      .leftJoin(projects, eq(projects.id, notes.projectId))
      .leftJoin(creator, eq(creator.id, notes.createdBy))
      .leftJoin(updater, eq(updater.id, notes.updatedBy))
      .$dynamic();
  }

  private visible(): SQL {
    return and(isNull(notes.deletedAt), isNull(projects.deletedAt))!;
  }

  async list(actor: Actor, q: NoteListQuery): Promise<NoteListItemDto[]> {
    assertCan(actor, 'notes', 'read');
    const where: (SQL | undefined)[] = [
      this.visible(),
      scopeWhere(actor, { projectId: notes.projectId, leadId: projects.leadId }),
    ];
    if (q.project === 'none') where.push(isNull(notes.projectId));
    else if (q.project) {
      const p = await this.projectsSvc.findForActor(this.db, actor, q.project.toUpperCase());
      where.push(eq(notes.projectId, p.id));
    }
    if (q.q) where.push(or(ilike(notes.title, likeEscape(q.q)), ilike(notes.bodyMd, likeEscape(q.q))));
    const rows = await this.select()
      .where(and(...where))
      .orderBy(desc(notes.pinned), desc(notes.updatedAt))
      .limit(500);
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      title: r.title,
      excerpt: excerpt(r.body),
      pinned: r.pinned,
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      updatedBy: asRef(r.updatedBy),
      updatedAt: iso(r.updatedAt),
    }));
  }

  private async row(actor: Actor, key: string) {
    const [r] = await this.select()
      .where(and(eq(notes.key, key), this.visible()))
      .limit(1);
    if (!r) throw new NotFoundException(`Nie znaleziono notatki ${key}`);
    assertInScope(actor, { projectId: r.projectId, leadId: r.leadId }, `Nie znaleziono notatki ${key}`);
    return r;
  }

  async get(actor: Actor, key: string): Promise<NoteDto> {
    assertCan(actor, 'notes', 'read');
    const r = await this.row(actor, key);
    const files = await this.files.listFor('note', [r.id]);
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      body: r.body,
      pinned: r.pinned,
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      createdBy: asRef(r.createdBy),
      updatedBy: asRef(r.updatedBy),
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
      attachments: files.get(r.id) ?? [],
    };
  }

  async create(user: Actor, input: CreateNoteInput): Promise<NoteDto> {
    assertCan(user, 'notes', 'create');
    if (!input.projectKey && !inScope(user, { projectId: null, leadId: null }))
      throw new ForbiddenException('Agent nie ma dostępu do notatek bez projektu');
    const key = await this.db.transaction(async (tx) => {
      let projectId: string | null = null;
      if (input.projectKey) {
        const p = await this.projectsSvc.findForActor(tx, user, input.projectKey);
        if (p.status === 'archived')
          throw new ConflictException('Projekt jest zarchiwizowany, nie można dodawać notatek');
        projectId = p.id;
      }
      const k = `N-${await nextNumber(tx, 'note')}`;
      const [n] = await tx
        .insert(notes)
        .values({
          key: k,
          projectId,
          title: input.title,
          bodyMd: input.body,
          pinned: input.pinned,
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: notes.id });
      await this.audit.record(tx, {
        type: 'note.created',
        actorId: user.id,
        objectType: 'note',
        objectId: n!.id,
        projectId,
        data: { key: k, title: input.title, projectKey: input.projectKey ?? null },
      });
      return k;
    });
    return this.get(user, key);
  }

  async update(user: Actor, key: string, input: UpdateNoteInput): Promise<NoteDto> {
    assertCan(user, 'notes', 'update');
    const cur = await this.row(user, key);
    await this.db.transaction(async (tx) => {
      await tx
        .update(notes)
        .set({
          title: input.title,
          bodyMd: input.body,
          pinned: input.pinned,
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(notes.id, cur.id));
      await this.audit.record(tx, {
        type: 'note.updated',
        actorId: user.id,
        objectType: 'note',
        objectId: cur.id,
        projectId: cur.projectId,
        data: {
          key,
          ...(input.title !== undefined && input.title !== cur.title
            ? { title: [cur.title, input.title] }
            : {}),
          ...(input.body !== undefined && input.body !== cur.body ? { body: true } : {}),
          ...(input.pinned !== undefined && input.pinned !== cur.pinned ? { pinned: input.pinned } : {}),
        },
      });
    });
    return this.get(user, key);
  }

  async remove(user: Actor, key: string): Promise<void> {
    const cur = await this.row(user, key);
    assertCanDelete(user, 'notes', { createdBy: cur.createdById, leadId: cur.leadId });
    await this.db.transaction(async (tx) => {
      await tx.update(notes).set({ deletedAt: new Date(), deletedBy: user.id }).where(eq(notes.id, cur.id));
      await this.audit.record(tx, {
        type: 'note.deleted',
        actorId: user.id,
        objectType: 'note',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, title: cur.title },
      });
    });
  }
}
