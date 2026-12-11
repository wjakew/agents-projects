import {
  agents,
  apiUsage,
  changeRequests,
  type Db,
  events,
  principals,
  projectMembers,
  projects,
  tasks,
  users,
} from '@ap/db';
import type {
  DashboardAgentDto,
  DashboardChangeDto,
  DashboardDto,
  DashboardProjectDto,
  EventDto,
} from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { loadEvents, toEventDto } from '../events/event-query';
import { isoOrNull, pref } from '../work/common';
import { DraftsService } from '../work/drafts.service';
import { NotificationsService } from '../work/notifications.service';
import { TasksService } from '../work/tasks.service';

/** Przerwa, po której kolejne otwarcie pulpitu jest nową wizytą. */
const VISIT_GAP = sql`interval '30 minutes'`;
/** Pierwsza wizyta: zmiany z ostatniej doby; po długiej nieobecności najwyżej z tygodnia. */
const FIRST_VISIT = sql`interval '24 hours'`;
const MAX_SINCE = sql`interval '7 days'`;
/** Zmiany tego samego autora w tym samym projekcie bliżej niż to okno łączą się w jeden wpis. */
const GROUP_WINDOW_MS = 30 * 60_000;
const MAX_EVENTS = 300;
const MAX_CHANGES = 30;

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Łączy serie zmian (zdarzenia od najnowszego) w wpisy „Co się zmieniło”. */
export function groupChanges(items: EventDto[], windowMs = GROUP_WINDOW_MS): DashboardChangeDto[] {
  const out: DashboardChangeDto[] = [];
  for (const e of items) {
    const g = out.at(-1);
    const oldest = g?.events.at(-1);
    if (
      g &&
      oldest &&
      g.actor?.id === e.actor?.id &&
      g.project?.key === e.project?.key &&
      new Date(oldest.at).getTime() - new Date(e.at).getTime() <= windowMs
    )
      g.events.push(e);
    else out.push({ actor: e.actor, project: e.project, at: e.at, events: [e] });
  }
  return out;
}

/**
 * Pulpit „Mój dzień”. Tylko dla ludzi (agenci mają GET /me i feed zdarzeń). Uprawnienia: każdy
 * zalogowany człowiek widzi wszystkie dane do odczytu, więc filtrujemy tylko to, co dotyczy jego:
 * przypisane zadania, propozycje, które może rozpatrzyć, jego projekty.
 */
@Injectable()
export class DashboardService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly tasksSvc: TasksService,
    private readonly drafts: DraftsService,
    private readonly notifications: NotificationsService,
  ) {}

  async get(user: AuthUser): Promise<DashboardDto> {
    const [since, today] = await Promise.all([this.visit(user.id), this.today()]);
    const [taskList, proposals, mentions, changes, projectList, agentList] = await Promise.all([
      this.tasksSvc.forDashboard(user.id),
      this.proposals(user),
      this.mentions(user),
      this.changes(user, since),
      this.projects(user.id),
      user.role === 'admin' ? this.agents() : Promise.resolve(null),
    ]);
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(today, i);
      return {
        date,
        due: taskList.filter((t) => t.dueDate === date && t.assignee?.id === user.id).length,
      };
    });
    return {
      today,
      since: since.toISOString(),
      tasks: taskList,
      days,
      proposals,
      mentions,
      changes,
      projects: projectList,
      agents: agentList,
    };
  }

  /**
   * Zapisuje otwarcie pulpitu i zwraca początek okna zmian. Odświeżenia w trakcie wizyty
   * (mniej niż 30 minut przerwy) nie przesuwają tego początku, więc lista się nie zeruje.
   * To stan interfejsu, jak przeczytanie powiadomienia, a nie zmiana danych: bez zdarzenia.
   */
  private async visit(userId: string): Promise<Date> {
    const [r] = await this.db
      .update(users)
      .set({
        dashboardSeenAt: sql`case
          when ${users.dashboardVisitAt} is null then now() - ${FIRST_VISIT}
          when ${users.dashboardVisitAt} < now() - ${VISIT_GAP} then greatest(${users.dashboardVisitAt}, now() - ${MAX_SINCE})
          else ${users.dashboardSeenAt} end`,
        dashboardVisitAt: sql`now()`,
      })
      .where(eq(users.id, userId))
      .returning({ seenAt: users.dashboardSeenAt });
    return r?.seenAt ?? new Date(Date.now() - 24 * 3600_000);
  }

  private async today(): Promise<string> {
    const r = await this.db.execute<{ today: string }>(
      sql`select to_char(current_date, 'YYYY-MM-DD') as today`,
    );
    return r.rows[0]!.today;
  }

  /** Oczekujące propozycje, które ten człowiek może rozpatrzyć (te same reguły co przy decyzji). */
  private async proposals(user: AuthUser) {
    if (user.role === 'viewer') return [];
    const where: (SQL | undefined)[] = [eq(changeRequests.status, 'pending')];
    if (user.role !== 'admin')
      where.push(
        or(
          inArray(
            changeRequests.agentId,
            this.db.select({ id: agents.id }).from(agents).where(eq(agents.ownerId, user.id)),
          ),
          inArray(
            changeRequests.projectId,
            this.db.select({ id: projects.id }).from(projects).where(eq(projects.leadId, user.id)),
          ),
        ),
      );
    return this.drafts.load(where, 20, 'asc');
  }

  private async mentions(user: AuthUser) {
    const page = await this.notifications.list(user, { unread: true, limit: 50 });
    return page.items.filter((n) => n.type === 'mention' || n.type === 'comment').slice(0, 10);
  }

  /** Cudze zmiany od poprzedniej wizyty, zgrupowane w serie. */
  private async changes(user: AuthUser, since: Date): Promise<DashboardChangeDto[]> {
    const items = await loadEvents(
      this.db,
      [gt(events.at, since), or(isNull(events.actorId), ne(events.actorId, user.id))],
      { forward: false, limit: MAX_EVENTS },
    );
    return groupChanges(items.map(toEventDto)).slice(0, MAX_CHANGES);
  }

  private async projects(userId: string): Promise<DashboardProjectDto[]> {
    const count = (cond?: SQL) =>
      cond
        ? sql<number>`(count(${tasks.id}) filter (where ${cond}))::int`
        : sql<number>`count(${tasks.id})::int`;
    return this.db
      .select({
        key: projects.key,
        name: projects.name,
        total: count(),
        done: count(sql`${tasks.status} = 'done'`),
        inReview: count(sql`${tasks.status} = 'in_review'`),
        overdue: count(sql`${tasks.status} <> 'done' and ${tasks.dueDate} < current_date`),
      })
      .from(projects)
      .leftJoin(tasks, and(eq(tasks.projectId, projects.id), isNull(tasks.deletedAt)))
      .where(
        and(
          isNull(projects.deletedAt),
          eq(projects.status, 'active'),
          or(
            eq(projects.leadId, userId),
            inArray(
              projects.id,
              this.db
                .select({ id: projectMembers.projectId })
                .from(projectMembers)
                .where(eq(projectMembers.principalId, userId)),
            ),
          ),
        ),
      )
      .groupBy(projects.id)
      .orderBy(asc(projects.name))
      .limit(8);
  }

  private async agents(): Promise<DashboardAgentDto[]> {
    const today = sql`${apiUsage.hour} >= date_trunc('day', now())`;
    const rows = await this.db
      .select({
        agent: pref(principals),
        status: agents.status,
        lastSeenAt: agents.lastSeenAt,
        callsToday: sql<number>`coalesce((select sum(${apiUsage.calls}) from ${apiUsage} where ${apiUsage.agentId} = ${agents.id} and ${today}), 0)::int`,
        errorsToday: sql<number>`coalesce((select sum(${apiUsage.errors}) from ${apiUsage} where ${apiUsage.agentId} = ${agents.id} and ${today}), 0)::int`,
      })
      .from(agents)
      .innerJoin(principals, eq(principals.id, agents.id))
      .orderBy(sql`${agents.lastSeenAt} desc nulls last`)
      .limit(6);
    return rows.map((r) => ({
      agent: { ...r.agent, kind: 'agent' as const },
      status: r.status,
      lastSeenAt: isoOrNull(r.lastSeenAt),
      callsToday: r.callsToday,
      errorsToday: r.errorsToday,
    }));
  }
}
