import { AGENT_ACTION_LABELS, AGENT_RESOURCE_LABELS, type AgentAction, type AgentResource } from '@ap/shared';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { type Column, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';

/*
 * Jedno miejsce decyzji o dostępie, używane przez serwisy (nie tylko kontrolery).
 *
 * Ludzie (role): odczyt każdy; tworzenie i edycja Member/Admin; usuwanie Admin, autor albo lider projektu.
 * Agenci (macierz + zakres):
 *   - akcja musi być w macierzy dla typu obiektu, inaczej 403;
 *   - obiekt musi być w zakresie (wszystko / wybrane projekty / projekty lidera, opcjonalnie obiekty
 *     bez projektu), inaczej 404: agent nie dowiaduje się o istnieniu obiektów spoza zakresu.
 */

export function assertCan(actor: Actor, resource: AgentResource, action: AgentAction): void {
  if (actor.kind === 'user') {
    if (action !== 'read' && actor.role === 'viewer')
      throw new ForbiddenException('Rola Viewer ma dostęp tylko do podglądu');
    return;
  }
  if (!actor.permissions[resource]?.includes(action))
    throw new ForbiddenException(
      `Agent nie ma uprawnienia: ${AGENT_RESOURCE_LABELS[resource]} – ${AGENT_ACTION_LABELS[action].toLowerCase()}`,
    );
}

/** Obiekt widziany przez pryzmat projektu: id projektu (null = bez projektu) i jego lider. */
export interface Scoped {
  projectId: string | null;
  leadId: string | null;
}

export function inScope(actor: Actor, o: Scoped): boolean {
  if (actor.kind === 'user') return true;
  const s = actor.scope;
  if (s.mode === 'all') return true;
  if (o.projectId === null) return s.standalone;
  if (s.mode === 'projects') return s.projectIds.includes(o.projectId);
  return !!s.leadId && o.leadId === s.leadId;
}

/** Poza zakresem agenta obiekt „nie istnieje”. */
export function assertInScope(actor: Actor, o: Scoped, notFound: string): void {
  if (!inScope(actor, o)) throw new NotFoundException(notFound);
}

/** Warunek SQL ograniczający listę do zakresu agenta (undefined = bez ograniczeń). */
export function scopeWhere(actor: Actor, cols: { projectId: Column; leadId: Column }): SQL | undefined {
  if (actor.kind === 'user' || actor.scope.mode === 'all') return undefined;
  const s = actor.scope;
  const standalone = s.standalone ? isNull(cols.projectId) : undefined;
  if (s.mode === 'projects') {
    const inProjects = s.projectIds.length ? inArray(cols.projectId, s.projectIds) : undefined;
    return or(inProjects, standalone) ?? sql`false`;
  }
  return or(s.leadId ? eq(cols.leadId, s.leadId) : undefined, standalone) ?? sql`false`;
}

/** Usuwanie do kosza i przywracanie. */
export function assertCanDelete(
  actor: Actor,
  resource: AgentResource,
  o: { createdBy: string | null; leadId?: string | null },
): void {
  assertCan(actor, resource, 'delete');
  if (actor.kind === 'agent') return;
  if (actor.role === 'admin' || actor.id === o.createdBy || (o.leadId && actor.id === o.leadId)) return;
  throw new ForbiddenException('Usunąć może autor, lider projektu albo administrator');
}
