import { artifacts, type DbOrTx, diagrams, events, notes, principals, projects, tasks } from '@ap/db';
import type { EventDto } from '@ap/shared';
import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { inScope } from '../work/access';
import { asRef, iso, pref } from '../work/common';

/** Typy obiektów w feedzie i ich zasób w macierzy uprawnień agenta. */
export const FEED_RESOURCE = {
  project: 'projects',
  task: 'tasks',
  note: 'notes',
  diagram: 'diagrams',
  artifact: 'artifacts',
} as const;
export type FeedObjectType = keyof typeof FEED_RESOURCE;
export const FEED_OBJECT_TYPES = Object.keys(FEED_RESOURCE) as FeedObjectType[];

/**
 * Czat (ADR-028) płynie przez SSE i webhooki, ale nie trafia do feedu zmian (Aktywność, pulpit,
 * my_activity), żeby rozmowy nie zagłuszały zmian w pracy.
 */
export const CHAT_OBJECT_TYPES = ['chat_message', 'chat_channel'] as const;
export const STREAM_OBJECT_TYPES: string[] = [...FEED_OBJECT_TYPES, ...CHAT_OBJECT_TYPES];
const isChatObject = (t: string) => (CHAT_OBJECT_TYPES as readonly string[]).includes(t);

/** Zdarzenie z danymi potrzebnymi do sprawdzenia widoczności (projekt i jego lider). */
export interface LoadedEvent extends EventDto {
  projectId: string | null;
  leadId: string | null;
}

export async function loadEvents(
  db: DbOrTx,
  where: (SQL | undefined)[],
  opts: { forward: boolean; limit: number; types?: string[] },
): Promise<LoadedEvent[]> {
  const rows = await db
    .select({
      seq: events.seq,
      type: events.type,
      at: events.at,
      objectType: events.objectType,
      objectId: events.objectId,
      data: events.data,
      projectId: events.projectId,
      actor: pref(principals),
      projectKey: projects.key,
      projectName: projects.name,
      leadId: projects.leadId,
      taskKey: tasks.key,
      noteKey: notes.key,
      diagramKey: diagrams.key,
      artifactKey: artifacts.key,
    })
    .from(events)
    .leftJoin(principals, eq(principals.id, events.actorId))
    .leftJoin(projects, eq(projects.id, events.projectId))
    // Aktualny klucz dla zdarzeń bez klucza w danych (pliki, przywrócenie z kosza).
    .leftJoin(tasks, and(eq(events.objectType, 'task'), eq(sql`${tasks.id}::text`, events.objectId)))
    .leftJoin(notes, and(eq(events.objectType, 'note'), eq(sql`${notes.id}::text`, events.objectId)))
    .leftJoin(diagrams, and(eq(events.objectType, 'diagram'), eq(sql`${diagrams.id}::text`, events.objectId)))
    .leftJoin(
      artifacts,
      and(eq(events.objectType, 'artifact'), eq(sql`${artifacts.id}::text`, events.objectId)),
    )
    .where(and(inArray(events.objectType, opts.types ?? FEED_OBJECT_TYPES), ...where))
    .orderBy(opts.forward ? asc(events.seq) : desc(events.seq))
    .limit(opts.limit);

  return rows.map((r) => ({
    seq: r.seq,
    type: r.type,
    at: iso(r.at),
    actor: asRef(r.actor),
    objectType: r.objectType as EventDto['objectType'],
    objectId: r.objectId,
    objectKey:
      typeof r.data.key === 'string'
        ? r.data.key
        : r.objectType === 'project'
          ? (r.projectKey ?? null)
          : (r.taskKey ?? r.noteKey ?? r.diagramKey ?? r.artifactKey ?? null),
    project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
    data: r.data,
    projectId: r.projectId,
    leadId: r.leadId,
  }));
}

/** Bez pól wewnętrznych: to, co dostaje klient. */
export function toEventDto({ projectId: _p, leadId: _l, ...e }: LoadedEvent): EventDto {
  return e;
}

/**
 * Czy aktor może zobaczyć zdarzenie (SSE, webhooki). Ta sama reguła co filtr SQL w GET /events:
 * ludzie widzą wszystko, agent tylko typy z odczytem, pliki z files.read i obiekty ze swojego zakresu.
 */
export function canSeeEvent(actor: Actor, e: LoadedEvent): boolean {
  if (actor.kind === 'user') return true;
  if (isChatObject(e.objectType)) return actor.permissions.chat.includes('read');
  if (!actor.permissions[FEED_RESOURCE[e.objectType as FeedObjectType]]?.includes('read')) return false;
  if (e.type.startsWith('attachment.') && !actor.permissions.files.includes('read')) return false;
  return inScope(actor, { projectId: e.projectId, leadId: e.leadId });
}
