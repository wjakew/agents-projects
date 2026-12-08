import { attachments, type Db, principals, projects, tasks } from '@ap/db';
import {
  type CreateTaskInput,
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
import { and, asc, desc, eq, ilike, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, inScope, scopeWhere } from './access';
import { AttachmentsService } from './attachments.service';
import { asRef, assertAssignable, iso, likeEscape, nextNumber, pref } from './common';
import { ProjectsService } from './projects.service';

const assignee = alias(principals, 'assignee');
const creator = alias(principals, 'creator');
const updater = alias(principals, 'updater');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class TasksService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly files: AttachmentsService,
    private readonly projectsSvc: ProjectsService,
  ) {}

  private select() {
    return this.db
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
        projectId: tasks.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        leadId: projects.leadId,
        assignee: pref(assignee),
        createdBy: pref(creator),
        updatedBy: pref(updater),
        attachmentCount: sql<number>`(select count(*) from ${attachments} where ${attachments.ownerType} = 'task' and ${attachments.ownerId} = ${tasks.id} and ${attachments.deletedAt} is null)::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .leftJoin(assignee, eq(assignee.id, tasks.assigneeId))
      .leftJoin(creator, eq(creator.id, tasks.createdBy))
      .leftJoin(updater, eq(updater.id, tasks.updatedBy))
      .$dynamic();
  }

  private toDto(r: Awaited<ReturnType<TasksService['select']>>[number]): TaskDto {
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
    };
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
    const rows = await this.select()
      .where(and(...where))
      .orderBy(...(board ? [asc(tasks.position)] : [desc(tasks.updatedAt)]))
      .limit(1000);
    return rows.map((r) => this.toDto(r));
  }

  private async row(actor: Actor, key: string) {
    const [r] = await this.select()
      .where(and(eq(tasks.key, key), this.visible()))
      .limit(1);
    if (!r) throw new NotFoundException(`Nie znaleziono zadania ${key}`);
    assertInScope(actor, { projectId: r.projectId, leadId: r.leadId }, `Nie znaleziono zadania ${key}`);
    return r;
  }

  async get(actor: Actor, key: string): Promise<TaskDetailDto> {
    assertCan(actor, 'tasks', 'read');
    const r = await this.row(actor, key);
    const files = await this.files.listFor('task', [r.id]);
    return {
      ...this.toDto(r),
      description: r.description,
      projectLeadId: r.leadId,
      updatedBy: asRef(r.updatedBy),
      attachments: files.get(r.id) ?? [],
    };
  }

  async create(user: Actor, input: CreateTaskInput): Promise<TaskDetailDto> {
    assertCan(user, 'tasks', 'create');
    if (!input.projectKey && !inScope(user, { projectId: null, leadId: null }))
      throw new ForbiddenException('Agent nie ma dostępu do zadań bez projektu');
    const key = await this.db.transaction(async (tx) => {
      let projectId: string | null = null;
      let prefix = 'T';
      let scope = 'task';
      if (input.projectKey) {
        const p = await this.projectsSvc.findForActor(tx, user, input.projectKey);
        if (p.status === 'archived')
          throw new ConflictException('Projekt jest zarchiwizowany, nie można dodawać zadań');
        projectId = p.id;
        prefix = p.key;
        scope = `project:${p.id}`;
      }
      await assertAssignable(tx, [input.assigneeId]);
      const n = await nextNumber(tx, scope);
      const k = `${prefix}-${n}`;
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
      await this.audit.record(tx, {
        type: 'task.created',
        actorId: user.id,
        objectType: 'task',
        objectId: t!.id,
        projectId,
        data: { key: k, title: input.title, projectKey: input.projectKey ?? null },
      });
      return k;
    });
    return this.get(user, key);
  }

  async update(user: Actor, key: string, input: UpdateTaskInput): Promise<TaskDetailDto> {
    assertCan(user, 'tasks', 'update');
    const cur = await this.row(user, key);
    await this.db.transaction(async (tx) => {
      await assertAssignable(tx, [input.assigneeId]);
      const diff: Record<string, unknown> = {};
      const track = <K extends keyof UpdateTaskInput>(k: K, before: unknown) => {
        if (input[k] !== undefined && input[k] !== before) diff[k] = [before, input[k]];
      };
      track('title', cur.title);
      track('status', cur.status);
      track('priority', cur.priority);
      track('assigneeId', cur.assignee?.id ?? null);
      track('dueDate', cur.dueDate);
      if (input.description !== undefined && input.description !== cur.description) diff.description = true;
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
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, cur.id));
      // Samo przesunięcie w kolumnie nie jest zdarzeniem wartym audytu.
      if (!Object.keys(diff).length) return;
      const type = diff.status ? 'task.status_changed' : diff.assigneeId ? 'task.assigned' : 'task.updated';
      await this.audit.record(tx, {
        type,
        actorId: user.id,
        objectType: 'task',
        objectId: cur.id,
        projectId: cur.projectId,
        data: {
          key,
          ...diff,
          ...(diff.status ? { statusLabel: TASK_STATUS_LABELS[input.status!] } : {}),
        },
      });
    });
    return this.get(user, key);
  }

  async remove(user: Actor, key: string): Promise<void> {
    const cur = await this.row(user, key);
    assertCanDelete(user, 'tasks', { createdBy: cur.createdById, leadId: cur.leadId });
    await this.db.transaction(async (tx) => {
      await tx.update(tasks).set({ deletedAt: new Date(), deletedBy: user.id }).where(eq(tasks.id, cur.id));
      await this.audit.record(tx, {
        type: 'task.deleted',
        actorId: user.id,
        objectType: 'task',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, title: cur.title },
      });
    });
  }
}
