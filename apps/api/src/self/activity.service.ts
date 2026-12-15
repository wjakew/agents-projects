import {
  artifacts,
  changeRequests,
  type Db,
  diagrams,
  events,
  notes,
  notifications,
  projects,
  tasks,
} from '@ap/db';
import {
  type ActivitySection,
  type ActivityTaskDto,
  type AgentActivityDto,
  type AgentActivityQuery,
  activityNextActions,
  type ChangeRequestDto,
  type EventDto,
  type TaskDto,
} from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, like, lte, ne, not, or, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { FEED_OBJECT_TYPES, FEED_RESOURCE, loadEvents, toEventDto } from '../events/event-query';
import { scopeWhere } from '../work/access';
import { DraftsService } from '../work/drafts.service';
import { NotificationsService } from '../work/notifications.service';
import { TasksService } from '../work/tasks.service';

/** Bez kursora: zmiany z ostatniej doby. */
const FIRST_WINDOW = sql`interval '24 hours'`;
const COMMENT_RESOURCE = { task: 'tasks', note: 'notes', diagram: 'diagrams' } as const;

/**
 * Skrzynka agenta (i człowieka): wzmianki, powiadomienia, przypisane zadania, przeglądy, cudze zmiany
 * przy własnych obiektach od kursora i decyzje o propozycjach, z listą następnych kroków. Tylko odczyt:
 * „obsłużone” to przeczytane powiadomienia (POST /notifications/read), postęp w zmianach to kursor agenta.
 * Każda sekcja przestrzega tych samych uprawnień i zakresu co jej własny endpoint.
 */
@Injectable()
export class ActivityService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly notifications: NotificationsService,
    private readonly tasksSvc: TasksService,
    private readonly drafts: DraftsService,
  ) {}

  private canRead(actor: Actor, r: 'tasks' | 'notes' | 'diagrams' | 'artifacts' | 'projects'): boolean {
    return actor.kind === 'user' || actor.permissions[r].includes('read');
  }

  private canComment(actor: Actor, objectType: string): boolean {
    const r = COMMENT_RESOURCE[objectType as keyof typeof COMMENT_RESOURCE];
    if (!r) return false;
    return actor.kind === 'user' ? actor.role !== 'viewer' : actor.permissions[r].includes('update');
  }

  async get(actor: Actor, q: AgentActivityQuery): Promise<AgentActivityDto> {
    const want = (s: ActivitySection) => !q.include || q.include.includes(s);
    const [max] = await this.db.select({ max: sql<number | null>`max(${events.seq})` }).from(events);
    const head = Number(max?.max ?? 0);

    const [inbox, work, changes, proposals] = await Promise.all([
      want('mentions') || want('notifications')
        ? this.notifications.list(actor, { unread: true, limit: 100 })
        : Promise.resolve({ items: [], unread: 0 }),
      (want('tasks') || want('reviews')) && this.canRead(actor, 'tasks')
        ? this.tasksSvc.forActivity(actor, q.limit)
        : Promise.resolve({ assigned: [] as ActivityTaskDto[], reviews: [] as TaskDto[] }),
      want('changes')
        ? this.changes(actor, q, head)
        : Promise.resolve({ items: [] as EventDto[], next: head }),
      want('proposals') && actor.kind === 'agent'
        ? this.proposals(actor)
        : Promise.resolve({ pending: [] as ChangeRequestDto[], decided: [] as ChangeRequestDto[] }),
    ]);

    const mentions = want('mentions') ? inbox.items.filter((n) => n.type === 'mention') : [];
    const others = want('notifications') ? inbox.items.filter((n) => n.type !== 'mention') : [];
    const tasks = want('tasks') ? work.assigned : [];
    const reviews = want('reviews') ? work.reviews : [];
    const sections = { mentions, notifications: others, tasks, reviews, proposals };
    return {
      me: {
        id: actor.id,
        name: actor.name,
        kind: actor.kind,
        mode: actor.kind === 'agent' ? actor.mode : null,
      },
      cursor: q.after ?? null,
      nextCursor: changes.next,
      summary: {
        unreadNotifications: inbox.unread,
        unreadMentions: inbox.items.filter((n) => n.type === 'mention').length,
        assignedOpen: work.assigned.length,
        overdue: work.assigned.filter((t) => t.overdue).length,
        inReview: work.reviews.length,
        pendingProposals: proposals.pending.length,
        decidedProposals: proposals.decided.length,
        relatedChanges: changes.items.length,
      },
      ...sections,
      changes: changes.items,
      nextActions: activityNextActions(sections, {
        updateTasks:
          actor.kind === 'user' ? actor.role !== 'viewer' : actor.permissions.tasks.includes('update'),
        comment: (t) => this.canComment(actor, t),
      }),
    };
  }

  /**
   * Cudze zdarzenia przy „moich” obiektach: zadania przypisane do mnie albo przeze mnie utworzone,
   * moje notatki, diagramy i artefakty oraz komentarze, w których mnie wspomniano. Filtry typu,
   * plików i zakresu jak w GET /events. Kursor przesuwa się do końca dziennika, chyba że zmian jest
   * więcej niż limit: wtedy do ostatniej zwróconej.
   */
  private async changes(
    actor: Actor,
    q: AgentActivityQuery,
    head: number,
  ): Promise<{ items: EventDto[]; next: number }> {
    const types = FEED_OBJECT_TYPES.filter((t) => this.canRead(actor, FEED_RESOURCE[t]));
    if (!types.length) return { items: [], next: Math.max(head, q.after ?? 0) };
    const me = actor.id;
    const mine = (t: typeof tasks | typeof notes | typeof diagrams | typeof artifacts, extra?: SQL) =>
      sql`${events.objectId} in (select ${t.id}::text from ${t} where ${or(eq(t.createdBy, me), extra)})`;
    const involved = or(
      and(eq(events.objectType, 'task'), mine(tasks, eq(tasks.assigneeId, me))),
      and(eq(events.objectType, 'note'), mine(notes)),
      and(eq(events.objectType, 'diagram'), mine(diagrams)),
      and(eq(events.objectType, 'artifact'), mine(artifacts)),
      and(like(events.type, 'comment.%'), sql`${events.data}->'mentions' @> jsonb_build_array(${me}::text)`),
    );
    const where: (SQL | undefined)[] = [
      inArray(events.objectType, types),
      scopeWhere(actor, { projectId: events.projectId, leadId: projects.leadId }),
      or(isNull(events.actorId), ne(events.actorId, me)),
      lte(events.seq, head),
      involved,
    ];
    if (actor.kind === 'agent' && !actor.permissions.files.includes('read'))
      where.push(not(like(events.type, 'attachment.%')));
    const forward = q.after !== undefined;
    where.push(forward ? gt(events.seq, q.after!) : sql`${events.at} > now() - ${FIRST_WINDOW}`);
    const rows = await loadEvents(this.db, where, { forward, limit: q.limit });
    // Bez kursora: najnowsze, ale w odpowiedzi chronologicznie jak przy kursorze.
    const items = (forward ? rows : rows.reverse()).map(toEventDto);
    const next = forward && items.length === q.limit ? items.at(-1)!.seq : Math.max(head, q.after ?? 0);
    return { items, next };
  }

  /** Oczekujące propozycje agenta i rozpatrzone, których powiadomienia jeszcze nie przeczytał. */
  private async proposals(actor: Actor) {
    const unreadDecisions = this.db
      .select({ id: notifications.objectId })
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientId, actor.id),
          eq(notifications.type, 'proposal_decided'),
          isNull(notifications.readAt),
        ),
      );
    const [pending, decided] = await Promise.all([
      this.drafts.load(
        [eq(changeRequests.agentId, actor.id), eq(changeRequests.status, 'pending')],
        50,
        'asc',
      ),
      this.drafts.load(
        [
          eq(changeRequests.agentId, actor.id),
          ne(changeRequests.status, 'pending'),
          inArray(sql`${changeRequests.id}::text`, unreadDecisions),
        ],
        50,
      ),
    ]);
    return { pending, decided };
  }
}
