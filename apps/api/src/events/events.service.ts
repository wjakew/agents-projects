import { type Db, events, principals, projects } from '@ap/db';
import type { EventHeatmapDto, EventHeatmapQuery, EventListQuery, EventPageDto } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, eq, gt, gte, inArray, isNull, like, lt, not, or, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, scopeWhere } from '../work/access';
import { ProjectsService } from '../work/projects.service';
import { FEED_OBJECT_TYPES, FEED_RESOURCE, loadEvents, toEventDto } from './event-query';

type FeedFilter = Pick<EventListQuery, 'actor' | 'actorId' | 'project'>;

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Feed zmian na danych (projekty, zadania, notatki, pliki). Zdarzenia administracyjne
 * (użytkownicy, zaproszenia, agenci) nie trafiają do feedu.
 */
@Injectable()
export class EventsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly projectsSvc: ProjectsService,
  ) {}

  /**
   * Warunki widoczności i filtry wspólne dla feedu i mapy aktywności. Zapytanie musi łączyć
   * principals (autor) i projects (lider projektu) przez left join.
   */
  private async feedWhere(actor: Actor, q: FeedFilter): Promise<(SQL | undefined)[]> {
    let types = FEED_OBJECT_TYPES;
    if (actor.kind === 'agent')
      types = types.filter((t) => actor.permissions[FEED_RESOURCE[t]]?.includes('read'));
    if (!types.length) assertCan(actor, 'tasks', 'read'); // agent bez żadnego odczytu: 403
    const where: (SQL | undefined)[] = [
      inArray(events.objectType, types),
      scopeWhere(actor, { projectId: events.projectId, leadId: projects.leadId }),
    ];
    if (actor.kind === 'agent' && !actor.permissions.files.includes('read'))
      where.push(not(like(events.type, 'attachment.%')));
    if (q.actor) where.push(eq(principals.kind, q.actor === 'agents' ? 'agent' : 'user'));
    if (q.actorId) where.push(eq(events.actorId, q.actorId));
    if (q.project) {
      const p = await this.projectsSvc.findForActor(this.db, actor, q.project);
      where.push(eq(events.projectId, p.id));
    }
    return where;
  }

  async list(actor: Actor, q: EventListQuery): Promise<EventPageDto> {
    const where = await this.feedWhere(actor, q);
    if (q.types?.length) where.push(inArray(events.type, q.types));
    const forward = q.after !== undefined;
    if (forward) where.push(gt(events.seq, q.after!));
    else if (q.before !== undefined) where.push(lt(events.seq, q.before));

    const items = (await loadEvents(this.db, where, { forward, limit: q.limit })).map(toEventDto);

    // Kursor do kolejnego wywołania: ostatnie zwrócone zdarzenie albo bieżący koniec dziennika.
    let nextCursor: number;
    if (forward) nextCursor = items.length ? items[items.length - 1]!.seq : q.after!;
    else {
      const [m] = await this.db.select({ max: sql<number | null>`max(${events.seq})` }).from(events);
      nextCursor = Number(m?.max ?? 0);
    }
    return { items, nextCursor };
  }

  /**
   * Mapa aktywności: liczba zmian w każdym dniu ostatnich tygodni, w strefie czasowej klienta.
   * Te same reguły widoczności co feed, więc agent widzi tylko zmiany ze swojego zakresu.
   */
  async heatmap(actor: Actor, q: EventHeatmapQuery): Promise<EventHeatmapDto> {
    const where = await this.feedWhere(actor, q);
    const r = await this.db.execute<{ today: string }>(
      sql`select to_char((now() at time zone ${q.tz})::date, 'YYYY-MM-DD') as today`,
    );
    const to = r.rows[0]!.today;
    // Tydzień zaczyna się w poniedziałek; ostatnia kolumna to bieżący tydzień.
    const monday = addDays(to, -((new Date(`${to}T00:00:00Z`).getUTCDay() + 6) % 7));
    const from = addDays(monday, -(q.weeks - 1) * 7);

    const day = sql<string>`to_char((${events.at} at time zone ${q.tz})::date, 'YYYY-MM-DD')`;
    const rows = await this.db
      .select({
        date: day,
        count: sql<number>`count(*)::int`,
        agents: sql<number>`(count(*) filter (where ${principals.kind} = 'agent'))::int`,
      })
      .from(events)
      .leftJoin(principals, eq(principals.id, events.actorId))
      .leftJoin(projects, eq(projects.id, events.projectId))
      .where(
        and(
          // Zakres po kolumnie z indeksem: początek dnia `from` w strefie klienta.
          gte(events.at, sql`(${from}::date)::timestamp at time zone ${q.tz}`),
          // Zdarzenia usuniętych projektów nie świecą na mapie.
          or(isNull(events.projectId), isNull(projects.deletedAt)),
          ...where,
        ),
      )
      // Po numerze kolumny: strefa to parametr, więc to samo wyrażenie w GROUP BY byłoby innym $n.
      .groupBy(sql`1`);

    const byDate = new Map(rows.map((x) => [x.date, x]));
    const days: EventHeatmapDto['days'] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const x = byDate.get(d);
      days.push({ date: d, count: x?.count ?? 0, agents: x?.agents ?? 0 });
    }
    return {
      from,
      to,
      tz: q.tz,
      days,
      total: days.reduce((s, x) => s + x.count, 0),
      max: days.reduce((m, x) => Math.max(m, x.count), 0),
    };
  }
}
