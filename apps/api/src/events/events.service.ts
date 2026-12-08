import { type Db, events, notes, principals, projects, tasks } from '@ap/db';
import type { EventDto, EventListQuery, EventPageDto } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, like, lt, not, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, scopeWhere } from '../work/access';
import { asRef, iso, pref } from '../work/common';
import { ProjectsService } from '../work/projects.service';

const RESOURCE = { project: 'projects', task: 'tasks', note: 'notes' } as const;
type ObjectType = keyof typeof RESOURCE;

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

  async list(actor: Actor, q: EventListQuery): Promise<EventPageDto> {
    let types = Object.keys(RESOURCE) as ObjectType[];
    if (actor.kind === 'agent') types = types.filter((t) => actor.permissions[RESOURCE[t]].includes('read'));
    if (!types.length) assertCan(actor, 'tasks', 'read'); // agent bez żadnego odczytu: 403
    const where: (SQL | undefined)[] = [
      inArray(events.objectType, types),
      scopeWhere(actor, { projectId: events.projectId, leadId: projects.leadId }),
    ];
    if (actor.kind === 'agent' && !actor.permissions.files.includes('read'))
      where.push(not(like(events.type, 'attachment.%')));
    if (q.actor) where.push(eq(principals.kind, q.actor === 'agents' ? 'agent' : 'user'));
    if (q.project) {
      const p = await this.projectsSvc.findForActor(this.db, actor, q.project);
      where.push(eq(events.projectId, p.id));
    }
    if (q.types?.length) where.push(inArray(events.type, q.types));
    const forward = q.after !== undefined;
    if (forward) where.push(gt(events.seq, q.after!));
    else if (q.before !== undefined) where.push(lt(events.seq, q.before));

    const rows = await this.db
      .select({
        seq: events.seq,
        type: events.type,
        at: events.at,
        objectType: events.objectType,
        objectId: events.objectId,
        data: events.data,
        actor: pref(principals),
        projectKey: projects.key,
        projectName: projects.name,
        taskKey: tasks.key,
        noteKey: notes.key,
      })
      .from(events)
      .leftJoin(principals, eq(principals.id, events.actorId))
      .leftJoin(projects, eq(projects.id, events.projectId))
      // Aktualny klucz dla zdarzeń bez klucza w danych (pliki, przywrócenie z kosza).
      .leftJoin(tasks, and(eq(events.objectType, 'task'), eq(sql`${tasks.id}::text`, events.objectId)))
      .leftJoin(notes, and(eq(events.objectType, 'note'), eq(sql`${notes.id}::text`, events.objectId)))
      .where(and(...where))
      .orderBy(forward ? asc(events.seq) : desc(events.seq))
      .limit(q.limit);

    const items: EventDto[] = rows.map((r) => ({
      seq: r.seq,
      type: r.type,
      at: iso(r.at),
      actor: asRef(r.actor),
      objectType: r.objectType as ObjectType,
      objectId: r.objectId,
      objectKey:
        typeof r.data.key === 'string'
          ? r.data.key
          : r.objectType === 'project'
            ? (r.projectKey ?? null)
            : (r.taskKey ?? r.noteKey ?? null),
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      data: r.data,
    }));

    // Kursor do kolejnego wywołania: ostatnie zwrócone zdarzenie albo bieżący koniec dziennika.
    let nextCursor: number;
    if (forward) nextCursor = items.length ? items[items.length - 1]!.seq : q.after!;
    else {
      const [m] = await this.db.select({ max: sql<number | null>`max(${events.seq})` }).from(events);
      nextCursor = Number(m?.max ?? 0);
    }
    return { items, nextCursor };
  }
}
