import {
  agents,
  changeRequests,
  type Db,
  diagrams,
  labels,
  notes,
  principals,
  projects,
  taskLabels,
  tasks,
  users,
} from '@ap/db';
import {
  type ChangeFieldDto,
  type ChangeRequestDto,
  canonicalJson,
  type DiagramOp,
  PRIORITY_LABELS,
  type ProposedDto,
  TASK_STATUS_LABELS,
  type TaskPriority,
  type TaskStatus,
} from '@ap/shared';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor, AgentActor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { asRef, iso, isoOrNull, pref } from './common';
import { describeOps } from './diagram-ops';
import { NotificationsService } from './notifications.service';

export type DraftObject = 'project' | 'task' | 'note' | 'diagram';

export interface Proposal {
  action: 'create' | 'update' | 'delete';
  objectType: DraftObject;
  objectId?: string | null;
  objectKey?: string | null;
  projectId: string | null;
  /** Wejście jak dla REST (po walidacji). */
  payload: Record<string, unknown>;
  /** Wartości zmienianych pól w chwili propozycji. */
  base?: Record<string, unknown>;
  summary: string;
}

/** Agent w trybie draft: zapisy trafiają do kolejki propozycji zamiast do danych. */
export const isDraft = (a: Actor): boolean => a.kind === 'agent' && a.mode === 'draft';

/** Wynik zapisu w serwisie: obiekt albo propozycja (agent w trybie draft). */
export type Maybe<T> = T | ProposedDto;
export const isProposed = (r: unknown): r is ProposedDto =>
  !!r && typeof r === 'object' && (r as { proposed?: unknown }).proposed === true;

const FIELD_LABELS: Record<DraftObject, Record<string, string>> = {
  task: {
    title: 'Tytuł',
    description: 'Opis',
    status: 'Status',
    priority: 'Priorytet',
    assigneeId: 'Osoba',
    dueDate: 'Termin',
    labels: 'Etykiety',
    parentKey: 'Zadanie nadrzędne',
    projectKey: 'Projekt',
  },
  note: { title: 'Tytuł', body: 'Treść', pinned: 'Przypięta', projectKey: 'Projekt' },
  diagram: {
    title: 'Tytuł',
    description: 'Opis',
    pinned: 'Przypięty',
    projectKey: 'Projekt',
    doc: 'Diagram',
    mermaid: 'Diagram (Mermaid)',
    ops: 'Operacje',
  },
  project: {
    key: 'Klucz',
    name: 'Nazwa',
    description: 'Opis',
    leadId: 'Lider',
    status: 'Status',
    memberIds: 'Członkowie',
  },
};
/** Pola wewnętrzne, których nie pokazujemy w propozycji. */
const HIDDEN = new Set(['position', 'layout', 'baseVersion', 'direction']);

const agentP = alias(principals, 'agent_p');
const decider = alias(principals, 'decider');

@Injectable()
export class DraftsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async propose(a: Actor, p: Proposal): Promise<ProposedDto> {
    if (a.kind !== 'agent') throw new ForbiddenException('Propozycje zgłaszają tylko agenci');
    const actor: AgentActor = a;
    const id = await this.db.transaction(async (tx) => {
      const [cr] = await tx
        .insert(changeRequests)
        .values({
          agentId: actor.id,
          action: p.action,
          objectType: p.objectType,
          objectId: p.objectId ?? null,
          objectKey: p.objectKey ?? null,
          projectId: p.projectId,
          payload: p.payload,
          base: p.base ?? {},
          summary: p.summary.slice(0, 300),
        })
        .returning({ id: changeRequests.id });
      await this.audit.record(tx, {
        type: 'proposal.created',
        actorId: actor.id,
        objectType: p.objectType,
        objectId: p.objectId ?? cr!.id,
        projectId: p.projectId,
        data: {
          changeRequestId: cr!.id,
          action: p.action,
          ...(p.objectKey ? { key: p.objectKey } : {}),
          summary: p.summary,
        },
      });
      // Akceptuje właściciel agenta, a gdy go nie ma: administratorzy.
      const [a] = await tx.select({ ownerId: agents.ownerId }).from(agents).where(eq(agents.id, actor.id));
      const recipients = a?.ownerId
        ? [a.ownerId]
        : (
            await tx
              .select({ id: users.id })
              .from(users)
              .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
          ).map((u) => u.id);
      await this.notifications.notify(
        tx,
        actor.id,
        recipients.map((recipientId) => ({
          recipientId,
          type: 'proposal' as const,
          objectType: 'proposal',
          objectId: cr!.id,
          objectKey: p.objectKey ?? null,
          title: p.summary,
          projectId: p.projectId,
        })),
      );
      return cr!.id;
    });
    const [dto] = await this.load([eq(changeRequests.id, id)]);
    return {
      proposed: true,
      changeRequest: dto!,
      message:
        'Agent działa w trybie draft: zmiana czeka na akceptację człowieka. Wynik dostaniesz w powiadomieniach i zdarzeniach (proposal.accepted / proposal.rejected).',
    };
  }

  /** Załadowanie propozycji jako DTO z porównaniem pól i wykryciem konfliktu. */
  async load(
    where: (SQL | undefined)[],
    limit = 200,
    order: 'asc' | 'desc' = 'desc',
  ): Promise<ChangeRequestDto[]> {
    const rows = await this.db
      .select({
        cr: changeRequests,
        agent: pref(agentP),
        decidedBy: pref(decider),
        projectKey: projects.key,
        projectName: projects.name,
      })
      .from(changeRequests)
      .innerJoin(agentP, eq(agentP.id, changeRequests.agentId))
      .leftJoin(decider, eq(decider.id, changeRequests.decidedBy))
      .leftJoin(projects, eq(projects.id, changeRequests.projectId))
      .where(and(...where))
      .orderBy(order === 'asc' ? asc(changeRequests.createdAt) : desc(changeRequests.createdAt))
      .limit(limit);
    const ordered = rows;
    const names = await this.principalNames(ordered.map((r) => r.cr));
    const out: ChangeRequestDto[] = [];
    for (const r of ordered) {
      const cr = r.cr;
      const current =
        cr.action === 'update' && cr.status === 'pending' && cr.objectId
          ? await this.currentValues(cr.objectType, cr.objectId)
          : null;
      const stale =
        !!current && Object.entries(cr.base).some(([k, v]) => k in current && !same(current[k], v));
      out.push({
        id: cr.id,
        agent: asRef(r.agent)!,
        action: cr.action,
        objectType: cr.objectType,
        objectKey: cr.objectKey,
        project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
        summary: cr.summary,
        changes: this.changes(cr, names),
        status: cr.status,
        stale,
        decidedBy: asRef(r.decidedBy),
        decidedAt: isoOrNull(cr.decidedAt),
        reason: cr.reason,
        resultKey: cr.resultKey,
        createdAt: iso(cr.createdAt),
      });
    }
    return out;
  }

  private changes(cr: typeof changeRequests.$inferSelect, names: Map<string, string>): ChangeFieldDto[] {
    const labelsFor = FIELD_LABELS[cr.objectType];
    const fmt = (field: string, v: unknown): string | null => {
      if (v === null || v === undefined || v === '') return null;
      if (field === 'assigneeId' || field === 'leadId') return names.get(String(v)) ?? String(v);
      if (field === 'memberIds' && Array.isArray(v))
        return v.map((x) => names.get(String(x)) ?? x).join(', ');
      if (field === 'status' && cr.objectType === 'task')
        return TASK_STATUS_LABELS[v as TaskStatus] ?? String(v);
      if (field === 'status' && cr.objectType === 'project')
        return v === 'archived' ? 'Zarchiwizowany' : 'Aktywny';
      if (field === 'priority') return PRIORITY_LABELS[v as TaskPriority] ?? String(v);
      if (field === 'pinned') return v ? 'Tak' : 'Nie';
      if (field === 'ops' && Array.isArray(v))
        return v.length ? describeOps(v as DiagramOp[]) : 'Układ automatyczny';
      if (field === 'doc' && v && typeof v === 'object') {
        const d = v as { nodes?: unknown[]; edges?: unknown[] };
        return `${d.nodes?.length ?? 0} węzłów, ${d.edges?.length ?? 0} połączeń`;
      }
      if (field === 'mermaid') return `Kod Mermaid (${String(v).split('\n').length} linii)`;
      if (Array.isArray(v)) return v.join(', ');
      return String(v);
    };
    if (cr.action === 'delete') return [];
    return Object.entries(cr.payload)
      .filter(([k, v]) => !HIDDEN.has(k) && v !== undefined)
      .map(([field, after]) => ({
        field,
        label: labelsFor[field] ?? field,
        before: cr.action === 'update' ? fmt(field, cr.base[field]) : null,
        after: fmt(field, after),
      }));
  }

  private async principalNames(crs: (typeof changeRequests.$inferSelect)[]): Promise<Map<string, string>> {
    const ids = new Set<string>();
    for (const cr of crs)
      for (const src of [cr.payload, cr.base])
        for (const f of ['assigneeId', 'leadId', 'memberIds']) {
          const v = src[f];
          if (typeof v === 'string') ids.add(v);
          if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') ids.add(x);
        }
    if (!ids.size) return new Map();
    const rows = await this.db
      .select({ id: principals.id, name: principals.displayName })
      .from(principals)
      .where(inArray(principals.id, [...ids]));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Bieżące wartości pól obiektu w kształcie wejścia REST (do wykrycia konfliktu). */
  async currentValues(type: DraftObject, id: string): Promise<Record<string, unknown> | null> {
    if (type === 'task') {
      const parent = alias(tasks, 'parent');
      const [t] = await this.db
        .select({
          title: tasks.title,
          description: tasks.descriptionMd,
          status: tasks.status,
          priority: tasks.priority,
          assigneeId: tasks.assigneeId,
          dueDate: tasks.dueDate,
          parentKey: parent.key,
        })
        .from(tasks)
        .leftJoin(parent, eq(parent.id, tasks.parentId))
        .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
      if (!t) return null;
      const ls = await this.db
        .select({ name: labels.name })
        .from(taskLabels)
        .innerJoin(labels, eq(labels.id, taskLabels.labelId))
        .where(eq(taskLabels.taskId, id))
        .orderBy(asc(labels.name));
      return { ...t, labels: ls.map((l) => l.name) };
    }
    if (type === 'note') {
      const [n] = await this.db
        .select({ title: notes.title, body: notes.bodyMd, pinned: notes.pinned, projectKey: projects.key })
        .from(notes)
        .leftJoin(projects, eq(projects.id, notes.projectId))
        .where(and(eq(notes.id, id), isNull(notes.deletedAt)));
      return n ?? null;
    }
    if (type === 'diagram') {
      const [d] = await this.db
        .select({
          title: diagrams.title,
          description: diagrams.description,
          pinned: diagrams.pinned,
          projectKey: projects.key,
          version: diagrams.version,
          doc: diagrams.doc,
        })
        .from(diagrams)
        .leftJoin(projects, eq(projects.id, diagrams.projectId))
        .where(and(eq(diagrams.id, id), isNull(diagrams.deletedAt)));
      return d ? { ...d, doc: canonicalJson(d.doc) } : null;
    }
    const [p] = await this.db
      .select({
        name: projects.name,
        description: projects.descriptionMd,
        leadId: projects.leadId,
        status: projects.status,
      })
      .from(projects)
      .where(and(eq(projects.id, id), isNull(projects.deletedAt)));
    return p ?? null;
  }

  /** Agent w trybie draft nie usuwa plików: nie ma czego proponować, bo pliki nie mają wersji. */
  assertNotDraft(actor: Actor, what: string): void {
    if (isDraft(actor))
      throw new ForbiddenException(`Agent w trybie draft nie może: ${what}. Poproś człowieka o tę zmianę.`);
  }
}

/** Porównanie wartości pól (tablice etykiet bez względu na kolejność i wielkość liter). */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    const norm = (x: unknown[]) =>
      x
        .map((v) => String(v).toLowerCase())
        .sort()
        .join('\u0000');
    return norm(a) === norm(b);
  }
  return (a ?? null) === (b ?? null);
}
