import {
  attachments,
  changeRequests,
  comments,
  type Db,
  type DbOrTx,
  labels,
  principals,
  projects,
  taskLabels,
  tasks,
} from '@ap/db';
import {
  type CreateTaskInput,
  type LabelDto,
  TASK_STATUS_LABELS,
  type TaskDetailDto,
  type TaskDto,
  type TaskListQuery,
  type UpdateTaskInput,
} from '@ap/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, exists, ilike, isNotNull, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, inScope, scopeWhere } from './access';
import { AttachmentsService } from './attachments.service';
import { asRef, assertAssignable, iso, likeEscape, nextNumber, pref } from './common';
import { DraftsService, isDraft, type Maybe } from './drafts.service';
import { LabelsService } from './labels.service';
import { NotificationsService } from './notifications.service';
import { ProjectsService } from './projects.service';
import { RevisionsService } from './revisions.service';

const assignee = alias(principals, 'assignee');
const creator = alias(principals, 'creator');
const updater = alias(principals, 'updater');
const parentT = alias(tasks, 'parent_task');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dodatkowe dane zdarzenia: kto zaakceptował propozycję, którą zmianę cofnięto. */
export type ChangeMeta = {
  approvedBy?: string;
  changeRequestId?: string;
  revertOf?: number;
  /** Przywrócenie wersji z historii (id wersji). */
  restoredFrom?: number;
};

@Injectable()
export class TasksService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly files: AttachmentsService,
    private readonly projectsSvc: ProjectsService,
    private readonly labels: LabelsService,
    private readonly revisions: RevisionsService,
    private readonly notifications: NotificationsService,
    private readonly drafts: DraftsService,
  ) {}

  private select(db: DbOrTx = this.db) {
    return db
      .select({
        id: tasks.id,
        key: tasks.key,
        title: tasks.title,
        description: tasks.descriptionMd,
        status: tasks.status,
        priority: tasks.priority,
        dueDate: tasks.dueDate,
        position: tasks.position,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        createdById: tasks.createdBy,
        updatedById: tasks.updatedBy,
        projectId: tasks.projectId,
        parentId: tasks.parentId,
        parentKey: parentT.key,
        parentTitle: parentT.title,
        projectKey: projects.key,
        projectName: projects.name,
        leadId: projects.leadId,
        assignee: pref(assignee),
        createdBy: pref(creator),
        updatedBy: pref(updater),
        attachmentCount: sql<number>`(select count(*) from ${attachments} where ${attachments.ownerType} = 'task' and ${attachments.ownerId} = ${tasks.id} and ${attachments.deletedAt} is null)::int`,
        subTotal: sql<number>`(select count(*) from ${tasks} as sub where sub.parent_id = ${tasks.id} and sub.deleted_at is null)::int`,
        subDone: sql<number>`(select count(*) from ${tasks} as sub where sub.parent_id = ${tasks.id} and sub.deleted_at is null and sub.status = 'done')::int`,
        commentCount: sql<number>`(select count(*) from ${comments} where ${comments.targetType} = 'task' and ${comments.targetId} = ${tasks.id} and ${comments.deletedAt} is null)::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .leftJoin(parentT, and(eq(parentT.id, tasks.parentId), isNull(parentT.deletedAt)))
      .leftJoin(assignee, eq(assignee.id, tasks.assigneeId))
      .leftJoin(creator, eq(creator.id, tasks.createdBy))
      .leftJoin(updater, eq(updater.id, tasks.updatedBy))
      .$dynamic();
  }

  private toDto(r: TaskRow, labelList: LabelDto[]): TaskDto {
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      status: r.status,
      priority: r.priority,
      assignee: asRef(r.assignee),
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      dueDate: r.dueDate,
      position: r.position,
      createdBy: asRef(r.createdBy),
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
      attachmentCount: r.attachmentCount,
      labels: labelList,
      parent: r.parentKey ? { key: r.parentKey, title: r.parentTitle! } : null,
      subtasks: { total: r.subTotal, done: r.subDone },
      comments: r.commentCount,
    };
  }

  private async toDtos(rows: TaskRow[]): Promise<TaskDto[]> {
    const ls = await this.labels.forTasks(
      this.db,
      rows.map((r) => r.id),
    );
    return rows.map((r) => this.toDto(r, ls.get(r.id) ?? []));
  }

  /** Zadania widoczne: nie w koszu i nie w projekcie, który jest w koszu. */
  private visible(): SQL {
    return and(isNull(tasks.deletedAt), isNull(projects.deletedAt))!;
  }

  async list(user: Actor, q: TaskListQuery): Promise<TaskDto[]> {
    assertCan(user, 'tasks', 'read');
    const where: (SQL | undefined)[] = [
      this.visible(),
      scopeWhere(user, { projectId: tasks.projectId, leadId: projects.leadId }),
    ];
    let board = false;
    if (q.project === 'none') where.push(isNull(tasks.projectId));
    else if (q.project) {
      const p = await this.projectsSvc.findForActor(this.db, user, q.project.toUpperCase());
      where.push(eq(tasks.projectId, p.id));
      board = true;
    }
    if (q.assignee === 'none') where.push(isNull(tasks.assigneeId));
    else if (q.assignee === 'me') where.push(eq(tasks.assigneeId, user.id));
    else if (q.assignee) {
      if (!UUID.test(q.assignee)) throw new BadRequestException('Nieprawidłowy filtr osoby');
      where.push(eq(tasks.assigneeId, q.assignee));
    }
    if (q.status) where.push(eq(tasks.status, q.status));
    if (q.q) where.push(or(ilike(tasks.title, likeEscape(q.q)), ilike(tasks.key, likeEscape(q.q))));
    if (q.label)
      where.push(
        exists(
          this.db
            .select({ one: sql`1` })
            .from(taskLabels)
            .innerJoin(labels, eq(labels.id, taskLabels.labelId))
            .where(
              and(eq(taskLabels.taskId, tasks.id), eq(sql`lower(${labels.name})`, q.label.toLowerCase())),
            ),
        ),
      );
    if (q.due === 'none') where.push(isNull(tasks.dueDate));
    else if (q.due === 'overdue')
      where.push(isNotNull(tasks.dueDate), lt(tasks.dueDate, sql`current_date`), ne(tasks.status, 'done'));
    else if (q.due === 'week')
      where.push(sql`${tasks.dueDate} between current_date and current_date + 7`, ne(tasks.status, 'done'));
    if (q.parent) {
      const parent = await this.row(user, q.parent);
      where.push(eq(tasks.parentId, parent.id));
    }
    const rows = await this.select()
      .where(and(...where))
      .orderBy(
        ...(board
          ? [asc(tasks.position)]
          : q.due
            ? [asc(tasks.dueDate), desc(tasks.updatedAt)]
            : [desc(tasks.updatedAt)]),
      )
      .limit(1000);
    return this.toDtos(rows);
  }

  /**
   * Zadania na pulpit człowieka: przypisane do niego i niezrobione, po terminie albo z terminem
   * w ciągu 7 dni (dziś + 6), oraz zadania w przeglądzie: jego własne albo z projektów, które prowadzi.
   */
  async forDashboard(userId: string): Promise<TaskDto[]> {
    const mine = eq(tasks.assigneeId, userId);
    const rows = await this.select()
      .where(
        and(
          this.visible(),
          ne(tasks.status, 'done'),
          or(
            and(mine, sql`${tasks.dueDate} <= current_date + 6`),
            and(eq(tasks.status, 'in_review'), or(mine, eq(projects.leadId, userId))),
          ),
        ),
      )
      .orderBy(sql`${tasks.dueDate} asc nulls last`, desc(tasks.updatedAt))
      .limit(200);
    return this.toDtos(rows);
  }

  /**
   * Skrzynka (GET /me/activity): otwarte zadania przypisane do aktora (po terminie, priorytet, termin)
   * i zadania „Do przeglądu”, które utworzył albo (człowiek) w projektach, które prowadzi. W zakresie aktora.
   */
  async forActivity(
    actor: Actor,
    limit: number,
  ): Promise<{ assigned: (TaskDto & { overdue: boolean })[]; reviews: TaskDto[] }> {
    assertCan(actor, 'tasks', 'read');
    const base = and(
      this.visible(),
      scopeWhere(actor, { projectId: tasks.projectId, leadId: projects.leadId }),
    );
    const overdue = sql`${tasks.dueDate} < current_date`;
    const [assigned, reviews, late] = await Promise.all([
      this.select()
        .where(and(base, eq(tasks.assigneeId, actor.id), ne(tasks.status, 'done')))
        .orderBy(
          sql`(${overdue}) desc nulls last`,
          sql`case ${tasks.priority} when 'high' then 0 when 'medium' then 1 else 2 end`,
          sql`${tasks.dueDate} asc nulls last`,
          desc(tasks.updatedAt),
        )
        .limit(limit),
      this.select()
        .where(
          and(
            base,
            eq(tasks.status, 'in_review'),
            or(isNull(tasks.assigneeId), ne(tasks.assigneeId, actor.id)),
            actor.kind === 'agent'
              ? eq(tasks.createdBy, actor.id)
              : or(eq(tasks.createdBy, actor.id), eq(projects.leadId, actor.id)),
          ),
        )
        .orderBy(asc(tasks.updatedAt))
        .limit(limit),
      this.db
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(eq(tasks.assigneeId, actor.id), ne(tasks.status, 'done'), isNull(tasks.deletedAt), overdue),
        ),
    ]);
    const lateIds = new Set(late.map((r) => r.id));
    return {
      assigned: (await this.toDtos(assigned)).map((t) => ({ ...t, overdue: lateIds.has(t.id) })),
      reviews: await this.toDtos(reviews),
    };
  }

  /** Zadanie widoczne dla aktora (404 poza zakresem). Używane też przez komentarze i historię. */
  async row(actor: Actor, key: string, db: DbOrTx = this.db) {
    const [r] = await this.select(db)
      .where(and(eq(tasks.key, key), this.visible()))
      .limit(1);
    if (!r) throw new NotFoundException(`Nie znaleziono zadania ${key}`);
    assertInScope(actor, { projectId: r.projectId, leadId: r.leadId }, `Nie znaleziono zadania ${key}`);
    return r;
  }

  async get(actor: Actor, key: string): Promise<TaskDetailDto> {
    assertCan(actor, 'tasks', 'read');
    const r = await this.row(actor, key);
    const [files, subs, ls, [pending]] = await Promise.all([
      this.files.listFor('task', [r.id]),
      this.select()
        .where(and(eq(tasks.parentId, r.id), this.visible()))
        .orderBy(asc(tasks.createdAt)),
      this.labels.forTasks(this.db, [r.id]),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(changeRequests)
        .where(and(eq(changeRequests.objectId, r.id), eq(changeRequests.status, 'pending'))),
    ]);
    return {
      ...this.toDto(r, ls.get(r.id) ?? []),
      description: r.description,
      projectLeadId: r.leadId,
      updatedBy: asRef(r.updatedBy),
      attachments: files.get(r.id) ?? [],
      subtaskList: await this.toDtos(subs),
      pendingProposals: pending?.n ?? 0,
    };
  }

  /** Zadanie nadrzędne: widoczne, w zakresie, samo nie jest podzadaniem. */
  private async parentFor(actor: Actor, key: string) {
    const p = await this.row(actor, key).catch(() => {
      throw new BadRequestException(`Nie znaleziono zadania nadrzędnego ${key}`);
    });
    if (p.parentId) throw new BadRequestException('Podzadanie nie może mieć własnych podzadań');
    return p;
  }

  async create(user: Actor, input: CreateTaskInput, meta: ChangeMeta = {}): Promise<Maybe<TaskDetailDto>> {
    assertCan(user, 'tasks', 'create');
    const parent = input.parentKey ? await this.parentFor(user, input.parentKey) : null;
    if (parent && input.projectKey !== undefined && (input.projectKey ?? null) !== parent.projectKey)
      throw new BadRequestException('Podzadanie musi być w tym samym projekcie co zadanie nadrzędne');
    const projectKey = parent ? parent.projectKey : (input.projectKey ?? null);
    if (!projectKey && !inScope(user, { projectId: null, leadId: null }))
      throw new ForbiddenException('Agent nie ma dostępu do zadań bez projektu');
    const project = projectKey ? await this.projectsSvc.findForActor(this.db, user, projectKey) : null;
    if (project?.status === 'archived')
      throw new ConflictException('Projekt jest zarchiwizowany, nie można dodawać zadań');
    await assertAssignable(this.db, [input.assigneeId]);

    if (isDraft(user))
      return this.drafts.propose(user, {
        action: 'create',
        objectType: 'task',
        projectId: project?.id ?? null,
        payload: { ...input, projectKey },
        summary: `Nowe zadanie „${input.title}”${projectKey ? ` w ${projectKey}` : ''}${parent ? ` (podzadanie ${parent.key})` : ''}`,
      });

    const key = await this.db.transaction(async (tx) => {
      const projectId = project?.id ?? null;
      const n = await nextNumber(tx, project ? `project:${project.id}` : 'task');
      const k = `${project?.key ?? 'T'}-${n}`;
      const [last] = await tx
        .select({ max: sql<number | null>`max(${tasks.position})` })
        .from(tasks)
        .where(
          and(
            projectId ? eq(tasks.projectId, projectId) : isNull(tasks.projectId),
            eq(tasks.status, input.status),
          ),
        );
      const [t] = await tx
        .insert(tasks)
        .values({
          key: k,
          projectId,
          parentId: parent?.id ?? null,
          title: input.title,
          descriptionMd: input.description,
          status: input.status,
          priority: input.priority,
          assigneeId: input.assigneeId ?? null,
          dueDate: input.dueDate ?? null,
          position: (last?.max ?? 0) + 1024,
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: tasks.id });
      const ls = await this.labels.ensure(tx, input.labels ?? [], user.id);
      await this.labels.setForTask(
        tx,
        t!.id,
        ls.map((l) => l.id),
      );
      const seq = await this.audit.record(tx, {
        type: 'task.created',
        actorId: user.id,
        objectType: 'task',
        objectId: t!.id,
        projectId,
        data: {
          key: k,
          title: input.title,
          projectKey,
          ...(parent ? { parentKey: parent.key } : {}),
          ...(ls.length ? { labels: ls.map((l) => l.name) } : {}),
          ...meta,
        },
      });
      await this.revisions.record(tx, {
        objectType: 'task',
        objectId: t!.id,
        title: input.title,
        content: input.description,
        actorId: user.id,
        eventSeq: seq,
      });
      if (input.assigneeId)
        await this.notifications.notify(tx, user.id, [
          {
            recipientId: input.assigneeId,
            type: 'assigned',
            objectType: 'task',
            objectId: t!.id,
            objectKey: k,
            title: input.title,
            projectId,
          },
        ]);
      return k;
    });
    return this.get(user, key);
  }

  async update(
    user: Actor,
    key: string,
    input: UpdateTaskInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<TaskDetailDto>> {
    assertCan(user, 'tasks', 'update');
    const cur = await this.row(user, key);
    await assertAssignable(this.db, [input.assigneeId]);
    const curLabels = (await this.labels.forTasks(this.db, [cur.id])).get(cur.id) ?? [];
    let parent: TaskRow | null | undefined;
    if (input.parentKey !== undefined && input.parentKey !== cur.parentKey) {
      if (input.parentKey === null) parent = null;
      else {
        if (input.parentKey === key)
          throw new BadRequestException('Zadanie nie może być własnym podzadaniem');
        if (cur.subTotal > 0)
          throw new BadRequestException('Zadanie ma podzadania, nie może być podzadaniem');
        parent = await this.parentFor(user, input.parentKey);
        if (parent.projectId !== cur.projectId)
          throw new BadRequestException('Podzadanie musi być w tym samym projekcie co zadanie nadrzędne');
      }
    }

    const before: Record<string, unknown> = {
      title: cur.title,
      description: cur.description,
      status: cur.status,
      priority: cur.priority,
      assigneeId: cur.assignee?.id ?? null,
      dueDate: cur.dueDate,
      labels: curLabels.map((l) => l.name),
      parentKey: cur.parentKey ?? null,
    };
    if (isDraft(user)) {
      const fields = Object.keys(input).filter(
        (k) => k !== 'position' && input[k as keyof UpdateTaskInput] !== undefined,
      );
      if (!fields.length) return this.get(user, key);
      return this.drafts.propose(user, {
        action: 'update',
        objectType: 'task',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: Object.fromEntries(fields.map((f) => [f, input[f as keyof UpdateTaskInput]])),
        base: Object.fromEntries(fields.map((f) => [f, before[f]])),
        summary: `Zmiana ${key}: ${fields.map((f) => FIELD_NAMES[f] ?? f).join(', ')}`,
      });
    }

    await this.db.transaction(async (tx) => {
      const diff: Record<string, unknown> = {};
      const track = <K extends keyof UpdateTaskInput>(k: K) => {
        if (input[k] !== undefined && input[k] !== before[k]) diff[k] = [before[k], input[k]];
      };
      track('title');
      track('status');
      track('priority');
      track('assigneeId');
      track('dueDate');
      if (parent !== undefined) diff.parentKey = [before.parentKey, parent?.key ?? null];
      if (input.description !== undefined && input.description !== cur.description) diff.description = true;
      if (input.labels !== undefined) {
        const ls = await this.labels.ensure(tx, input.labels, user.id);
        const names = ls.map((l) => l.name);
        const prev = before.labels as string[];
        if (
          [...names].sort().join('\u0000').toLowerCase() !== [...prev].sort().join('\u0000').toLowerCase()
        ) {
          await this.labels.setForTask(
            tx,
            cur.id,
            ls.map((l) => l.id),
          );
          diff.labels = [prev, names];
        }
      }
      await tx
        .update(tasks)
        .set({
          title: input.title,
          descriptionMd: input.description,
          status: input.status,
          priority: input.priority,
          assigneeId: input.assigneeId,
          dueDate: input.dueDate,
          position: input.position,
          ...(parent !== undefined ? { parentId: parent?.id ?? null } : {}),
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, cur.id));
      // Samo przesunięcie w kolumnie nie jest zdarzeniem wartym audytu.
      if (!Object.keys(diff).length) return;
      const type = diff.status ? 'task.status_changed' : diff.assigneeId ? 'task.assigned' : 'task.updated';
      const seq = await this.audit.record(tx, {
        type,
        actorId: user.id,
        objectType: 'task',
        objectId: cur.id,
        projectId: cur.projectId,
        data: {
          key,
          ...diff,
          ...(diff.status ? { statusLabel: TASK_STATUS_LABELS[input.status!] } : {}),
          ...meta,
        },
      });
      if (diff.title || diff.description)
        await this.revisions.record(tx, {
          objectType: 'task',
          objectId: cur.id,
          title: input.title ?? cur.title,
          content: input.description ?? cur.description,
          actorId: user.id,
          eventSeq: seq,
          before: {
            title: cur.title,
            content: cur.description,
            actorId: cur.updatedById,
            at: cur.updatedAt,
          },
        });
      if (diff.assigneeId && input.assigneeId)
        await this.notifications.notify(tx, user.id, [
          {
            recipientId: input.assigneeId,
            type: 'assigned',
            objectType: 'task',
            objectId: cur.id,
            objectKey: key,
            title: input.title ?? cur.title,
            projectId: cur.projectId,
          },
        ]);
    });
    return this.get(user, key);
  }

  async remove(user: Actor, key: string, meta: ChangeMeta = {}): Promise<Maybe<void>> {
    const cur = await this.row(user, key);
    // Cofnięcie zmiany agenta (revertOf) może zrobić każdy członek zespołu, nie tylko autor.
    if (meta.revertOf) assertCan(user, 'tasks', 'update');
    else assertCanDelete(user, 'tasks', { createdBy: cur.createdById, leadId: cur.leadId });
    if (isDraft(user))
      return this.drafts.propose(user, {
        action: 'delete',
        objectType: 'task',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: {},
        summary: `Usunięcie ${key} „${cur.title}”`,
      });
    await this.db.transaction(async (tx) => {
      await tx.update(tasks).set({ deletedAt: new Date(), deletedBy: user.id }).where(eq(tasks.id, cur.id));
      await this.audit.record(tx, {
        type: 'task.deleted',
        actorId: user.id,
        objectType: 'task',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, title: cur.title, ...meta },
      });
    });
  }
}

type TaskRow = Awaited<ReturnType<TasksService['row']>>;

const FIELD_NAMES: Record<string, string> = {
  title: 'tytuł',
  description: 'opis',
  status: 'status',
  priority: 'priorytet',
  assigneeId: 'osoba',
  dueDate: 'termin',
  labels: 'etykiety',
  parentKey: 'zadanie nadrzędne',
};
