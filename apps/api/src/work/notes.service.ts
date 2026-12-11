import { changeRequests, comments, type Db, type DbOrTx, notes, principals, projects } from '@ap/db';
import type { CreateNoteInput, NoteDto, NoteListItemDto, NoteListQuery, UpdateNoteInput } from '@ap/shared';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, ilike, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, inScope, scopeWhere } from './access';
import { AttachmentsService } from './attachments.service';
import { asRef, iso, likeEscape, nextNumber, pref } from './common';
import { DraftsService, isDraft, type Maybe } from './drafts.service';
import { ProjectsService } from './projects.service';
import { RevisionsService } from './revisions.service';
import type { ChangeMeta } from './tasks.service';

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
    // tabele: wiersz separatora znika, kreski między komórkami zamieniają się w odstępy
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm, ' ')
    .replace(/[ \t]*\|[ \t]*/g, ' ')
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
    private readonly revisions: RevisionsService,
    private readonly drafts: DraftsService,
  ) {}

  private select(db: DbOrTx = this.db) {
    return db
      .select({
        id: notes.id,
        key: notes.key,
        title: notes.title,
        body: notes.bodyMd,
        pinned: notes.pinned,
        createdAt: notes.createdAt,
        updatedAt: notes.updatedAt,
        createdById: notes.createdBy,
        updatedById: notes.updatedBy,
        projectId: notes.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        leadId: projects.leadId,
        createdBy: pref(creator),
        updatedBy: pref(updater),
        commentCount: sql<number>`(select count(*) from ${comments} where ${comments.targetType} = 'note' and ${comments.targetId} = ${notes.id} and ${comments.deletedAt} is null)::int`,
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

  /** Notatka widoczna dla aktora (404 poza zakresem). */
  async row(actor: Actor, key: string, db: DbOrTx = this.db) {
    const [r] = await this.select(db)
      .where(and(eq(notes.key, key), this.visible()))
      .limit(1);
    if (!r) throw new NotFoundException(`Nie znaleziono notatki ${key}`);
    assertInScope(actor, { projectId: r.projectId, leadId: r.leadId }, `Nie znaleziono notatki ${key}`);
    return r;
  }

  async get(actor: Actor, key: string): Promise<NoteDto> {
    assertCan(actor, 'notes', 'read');
    const r = await this.row(actor, key);
    const [files, [pending]] = await Promise.all([
      this.files.listFor('note', [r.id]),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(changeRequests)
        .where(and(eq(changeRequests.objectId, r.id), eq(changeRequests.status, 'pending'))),
    ]);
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
      comments: r.commentCount,
      pendingProposals: pending?.n ?? 0,
    };
  }

  async create(user: Actor, input: CreateNoteInput, meta: ChangeMeta = {}): Promise<Maybe<NoteDto>> {
    assertCan(user, 'notes', 'create');
    if (!input.projectKey && !inScope(user, { projectId: null, leadId: null }))
      throw new ForbiddenException('Agent nie ma dostępu do notatek bez projektu');
    const project = input.projectKey
      ? await this.projectsSvc.findForActor(this.db, user, input.projectKey)
      : null;
    if (project?.status === 'archived')
      throw new ConflictException('Projekt jest zarchiwizowany, nie można dodawać notatek');
    if (isDraft(user))
      return this.drafts.propose(user, {
        action: 'create',
        objectType: 'note',
        projectId: project?.id ?? null,
        payload: { ...input },
        summary: `Nowa notatka „${input.title}”${input.projectKey ? ` w ${input.projectKey}` : ''}`,
      });
    const key = await this.db.transaction(async (tx) => {
      const projectId = project?.id ?? null;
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
      const seq = await this.audit.record(tx, {
        type: 'note.created',
        actorId: user.id,
        objectType: 'note',
        objectId: n!.id,
        projectId,
        data: { key: k, title: input.title, projectKey: input.projectKey ?? null, ...meta },
      });
      await this.revisions.record(tx, {
        objectType: 'note',
        objectId: n!.id,
        title: input.title,
        content: input.body,
        actorId: user.id,
        eventSeq: seq,
      });
      return k;
    });
    return this.get(user, key);
  }

  async update(
    user: Actor,
    key: string,
    input: UpdateNoteInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<NoteDto>> {
    assertCan(user, 'notes', 'update');
    const cur = await this.row(user, key);
    // Przeniesienie: cel musi być widoczny dla aktora i aktywny; agent z zakresem projektów nie wyniesie notatki poza nie.
    let target: { id: string; key: string } | null | undefined;
    if (input.projectKey !== undefined && (input.projectKey ?? null) !== (cur.projectKey ?? null)) {
      if (input.projectKey === null) {
        if (!inScope(user, { projectId: null, leadId: null }))
          throw new ForbiddenException('Agent nie ma dostępu do notatek bez projektu');
        target = null;
      } else {
        const p = await this.projectsSvc.findForActor(this.db, user, input.projectKey);
        if (p.status === 'archived')
          throw new ConflictException('Projekt jest zarchiwizowany, nie można przenosić do niego notatek');
        target = { id: p.id, key: p.key };
      }
    }
    if (isDraft(user)) {
      const before: Record<string, unknown> = {
        title: cur.title,
        body: cur.body,
        pinned: cur.pinned,
        projectKey: cur.projectKey ?? null,
      };
      const fields = Object.keys(input).filter((k) => input[k as keyof UpdateNoteInput] !== undefined);
      return this.drafts.propose(user, {
        action: 'update',
        objectType: 'note',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: Object.fromEntries(fields.map((f) => [f, input[f as keyof UpdateNoteInput]])),
        base: Object.fromEntries(fields.map((f) => [f, before[f]])),
        summary: `Zmiana ${key}: ${fields.map((f) => ({ title: 'tytuł', body: 'treść', pinned: 'przypięcie', projectKey: 'projekt' })[f] ?? f).join(', ')}`,
      });
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(notes)
        .set({
          title: input.title,
          bodyMd: input.body,
          pinned: input.pinned,
          ...(target !== undefined ? { projectId: target?.id ?? null } : {}),
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(notes.id, cur.id));
      const titleChanged = input.title !== undefined && input.title !== cur.title;
      const bodyChanged = input.body !== undefined && input.body !== cur.body;
      const seq = await this.audit.record(tx, {
        type: 'note.updated',
        actorId: user.id,
        objectType: 'note',
        objectId: cur.id,
        projectId: target !== undefined ? (target?.id ?? null) : cur.projectId,
        data: {
          key,
          ...(target !== undefined ? { projectKey: [cur.projectKey ?? null, target?.key ?? null] } : {}),
          ...(input.title !== undefined && input.title !== cur.title
            ? { title: [cur.title, input.title] }
            : {}),
          ...(input.body !== undefined && input.body !== cur.body ? { body: true } : {}),
          ...(input.pinned !== undefined && input.pinned !== cur.pinned ? { pinned: input.pinned } : {}),
          ...meta,
        },
      });
      if (titleChanged || bodyChanged)
        await this.revisions.record(tx, {
          objectType: 'note',
          objectId: cur.id,
          title: input.title ?? cur.title,
          content: input.body ?? cur.body,
          actorId: user.id,
          eventSeq: seq,
          before: { title: cur.title, content: cur.body, actorId: cur.updatedById, at: cur.updatedAt },
        });
    });
    return this.get(user, key);
  }

  async remove(user: Actor, key: string, meta: ChangeMeta = {}): Promise<Maybe<void>> {
    const cur = await this.row(user, key);
    if (meta.revertOf) assertCan(user, 'notes', 'update');
    else assertCanDelete(user, 'notes', { createdBy: cur.createdById, leadId: cur.leadId });
    if (isDraft(user))
      return this.drafts.propose(user, {
        action: 'delete',
        objectType: 'note',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: {},
        summary: `Usunięcie ${key} „${cur.title}”`,
      });
    await this.db.transaction(async (tx) => {
      await tx.update(notes).set({ deletedAt: new Date(), deletedBy: user.id }).where(eq(notes.id, cur.id));
      await this.audit.record(tx, {
        type: 'note.deleted',
        actorId: user.id,
        objectType: 'note',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, title: cur.title, ...meta },
      });
    });
  }
}
