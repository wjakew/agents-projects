import { type Db, events, principals, projects } from '@ap/db';
import type { EventListQuery, EventPageDto } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { eq, gt, inArray, like, lt, not, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, scopeWhere } from '../work/access';
import { ProjectsService } from '../work/projects.service';
import { FEED_OBJECT_TYPES, FEED_RESOURCE, loadEvents, toEventDto } from './event-query';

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
}
