import {
  agents,
  comments,
  type Db,
  diagrams as diagramsT,
  notes as notesT,
  principals,
  projects as projectsT,
  tasks as tasksT,
  users,
} from '@ap/db';
import { type CommentDto, findMentions, type PrincipalRef } from '@ap/shared';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { AgentAuthService } from '../agents/agent-auth.service';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { authorId } from '../common/request-context';
import { InjectDb } from '../db/db.module';
import { assertCan, inScope } from '../work/access';
import { asRef, iso, isoOrNull, pref } from '../work/common';
import { DiagramsService } from '../work/diagrams.service';
import { excerpt, NotesService } from '../work/notes.service';
import { NotificationsService, type NotifyItem } from '../work/notifications.service';
import { ProjectsService } from '../work/projects.service';
import { TasksService } from '../work/tasks.service';

export type CommentTarget = 'task' | 'note' | 'diagram' | 'project';
export const COMMENT_RESOURCE = {
  task: 'tasks',
  note: 'notes',
  diagram: 'diagrams',
  project: 'projects',
} as const;
const RESOURCE = COMMENT_RESOURCE;

interface Target {
  type: CommentTarget;
  id: string;
  key: string;
  title: string;
  projectId: string | null;
  leadId: string | null;
  /** Osoby zainteresowane komentarzem: autor obiektu i osoba przypisana. */
  watchers: string[];
}

/**
 * Komentarze pod zadaniami, notatkami i diagramami. Czytać może każdy z odczytem obiektu, pisać: ludzie poza
 * rolą Viewer i agenci z uprawnieniem edycji obiektu. Edytuje autor, usuwa autor albo administrator.
 * @wzmianki dostają powiadomienie, ale agent tylko wtedy, gdy widzi obiekt (uprawnienie i zakres).
 */
@Injectable()
export class CommentsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly diagrams: DiagramsService,
    private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly agentAuth: AgentAuthService,
  ) {}

  private async target(actor: Actor, type: CommentTarget, key: string): Promise<Target> {
    assertCan(actor, RESOURCE[type], 'read');
    if (type === 'task') {
      const r = await this.tasks.row(actor, key);
      return {
        type,
        id: r.id,
        key: r.key,
        title: r.title,
        projectId: r.projectId,
        leadId: r.leadId,
        watchers: [r.assignee?.id, r.createdById].filter((x): x is string => !!x),
      };
    }
    if (type === 'project') {
      // Komentarze pod projektem (ADR-029): czyta każdy z odczytem projektu, powiadamia lidera.
      const p = await this.projects.get(actor, key);
      const [r] = await this.db
        .select({ id: projectsT.id, leadId: projectsT.leadId })
        .from(projectsT)
        .where(and(eq(projectsT.key, p.key), isNull(projectsT.deletedAt)));
      if (!r) throw new NotFoundException(`Nie znaleziono projektu ${key}`);
      return {
        type,
        id: r.id,
        key: p.key,
        title: p.name,
        projectId: r.id,
        leadId: r.leadId,
        watchers: [r.leadId].filter((x): x is string => !!x),
      };
    }
    if (type === 'diagram') {
      const r = await this.diagrams.row(actor, key);
      return {
        type,
        id: r.id,
        key: r.key,
        title: r.title,
        projectId: r.projectId,
        leadId: r.leadId,
        watchers: [r.createdById].filter((x): x is string => !!x),
      };
    }
    const r = await this.notes.row(actor, key);
    return {
      type,
      id: r.id,
      key: r.key,
      title: r.title,
      projectId: r.projectId,
      leadId: r.leadId,
      watchers: [r.createdById].filter((x): x is string => !!x),
    };
  }

  private async load(where: Parameters<typeof and>[number]): Promise<CommentDto[]> {
    const rows = await this.db
      .select({
        id: comments.id,
        body: comments.bodyMd,
        mentions: comments.mentions,
        createdAt: comments.createdAt,
        editedAt: comments.editedAt,
        author: pref(principals),
      })
      .from(comments)
      .leftJoin(principals, eq(principals.id, comments.authorId))
      .where(and(where, isNull(comments.deletedAt)))
      .orderBy(asc(comments.createdAt))
      .limit(500);
    const ids = [...new Set(rows.flatMap((r) => r.mentions))];
    const people = ids.length
      ? ((await this.db
          .select(pref(principals))
          .from(principals)
          .where(inArray(principals.id, ids))) as PrincipalRef[])
      : [];
    return rows.map((r) => ({
      id: r.id,
      body: r.body,
      author: asRef(r.author),
      mentions: r.mentions.map((id) => people.find((p) => p.id === id)).filter((p): p is PrincipalRef => !!p),
      createdAt: iso(r.createdAt),
      editedAt: isoOrNull(r.editedAt),
    }));
  }

  async list(actor: Actor, type: CommentTarget, key: string): Promise<CommentDto[]> {
    const t = await this.target(actor, type, key);
    return this.load(and(eq(comments.targetType, type), eq(comments.targetId, t.id)));
  }

  /** Aktywni ludzie i agenci, których można wspomnieć. */
  private async mentionable() {
    return this.db
      .select({ id: principals.id, name: principals.displayName, kind: principals.kind })
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(or(eq(users.status, 'active'), eq(agents.status, 'active')));
  }

  /** Agent dostaje powiadomienie tylko o obiekcie, który może zobaczyć. */
  private async visibleTo(ids: string[], kinds: Map<string, string>, t: Target): Promise<string[]> {
    const out: string[] = [];
    for (const id of ids) {
      if (kinds.get(id) !== 'agent') {
        out.push(id);
        continue;
      }
      const a = await this.agentAuth.loadAgent(id);
      if (a?.permissions[RESOURCE[t.type]]?.includes('read') && inScope(a, t)) out.push(id);
    }
    return out;
  }

  private notifyItems(
    t: Target,
    type: 'mention' | 'comment',
    ids: string[],
    body: string,
    sourceId?: string,
  ): NotifyItem[] {
    return ids.map((recipientId) => ({
      recipientId,
      type,
      objectType: t.type,
      objectId: t.id,
      objectKey: t.key,
      title: t.title,
      excerpt: excerpt(body, 200),
      projectId: t.projectId,
      sourceId,
    }));
  }

  async create(actor: Actor, type: CommentTarget, key: string, body: string): Promise<CommentDto> {
    const t = await this.target(actor, type, key);
    assertCan(actor, RESOURCE[type], 'update');
    const people = await this.mentionable();
    const kinds = new Map(people.map((p) => [p.id, p.kind]));
    const mentions = await this.visibleTo(findMentions(body, people), kinds, t);
    const watchers = await this.visibleTo(t.watchers, kinds, t);
    const id = await this.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(comments)
        .values({ targetType: type, targetId: t.id, bodyMd: body, mentions, authorId: authorId(actor.id) })
        .returning({ id: comments.id });
      await this.audit.record(tx, {
        type: 'comment.created',
        actorId: actor.id,
        objectType: type,
        objectId: t.id,
        projectId: t.projectId,
        data: { key: t.key, commentId: c!.id, excerpt: excerpt(body, 200), mentions },
      });
      await this.notifications.notify(tx, actor.id, [
        ...this.notifyItems(t, 'mention', mentions, body, c!.id),
        ...this.notifyItems(t, 'comment', watchers, body, c!.id),
      ]);
      return c!.id;
    });
    return (await this.load(eq(comments.id, id)))[0]!;
  }

  private async own(actor: Actor, id: string) {
    const [c] = await this.db
      .select()
      .from(comments)
      .where(and(eq(comments.id, id), isNull(comments.deletedAt)));
    if (!c) throw new NotFoundException('Nie znaleziono komentarza');
    // Komentarz pod obiektem spoza zakresu „nie istnieje”.
    const key = await this.keyOf(c.targetType, c.targetId);
    const t = await this.target(actor, c.targetType, key).catch(() => {
      throw new NotFoundException('Nie znaleziono komentarza');
    });
    return { c, t };
  }

  private async keyOf(type: CommentTarget, id: string): Promise<string> {
    const table =
      type === 'task' ? tasksT : type === 'note' ? notesT : type === 'diagram' ? diagramsT : projectsT;
    const [r] = await this.db.select({ key: table.key }).from(table).where(eq(table.id, id));
    if (!r) throw new NotFoundException('Nie znaleziono komentarza');
    return r.key;
  }

  async update(actor: Actor, id: string, body: string): Promise<CommentDto> {
    const { c, t } = await this.own(actor, id);
    if (c.authorId !== actor.id) throw new ForbiddenException('Komentarz może edytować tylko autor');
    const people = await this.mentionable();
    const kinds = new Map(people.map((p) => [p.id, p.kind]));
    const mentions = await this.visibleTo(findMentions(body, people), kinds, t);
    const added = mentions.filter((m) => !c.mentions.includes(m));
    await this.db.transaction(async (tx) => {
      await tx
        .update(comments)
        .set({ bodyMd: body, mentions, editedAt: new Date() })
        .where(eq(comments.id, id));
      await this.audit.record(tx, {
        type: 'comment.updated',
        actorId: actor.id,
        objectType: t.type,
        objectId: t.id,
        projectId: t.projectId,
        data: { key: t.key, commentId: id, excerpt: excerpt(body, 200), mentions },
      });
      await this.notifications.notify(tx, actor.id, this.notifyItems(t, 'mention', added, body, id));
    });
    return (await this.load(eq(comments.id, id)))[0]!;
  }

  async remove(actor: Actor, id: string): Promise<void> {
    const { c, t } = await this.own(actor, id);
    const admin = actor.kind === 'user' && actor.role === 'admin';
    if (c.authorId !== actor.id && !admin)
      throw new ForbiddenException('Komentarz może usunąć autor albo administrator');
    await this.db.transaction(async (tx) => {
      await tx.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, id));
      await this.audit.record(tx, {
        type: 'comment.deleted',
        actorId: actor.id,
        objectType: t.type,
        objectId: t.id,
        projectId: t.projectId,
        data: { key: t.key, commentId: id },
      });
    });
  }
}
