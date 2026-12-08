import {
  agentProjects,
  attachments,
  type Db,
  type DbOrTx,
  notes,
  principals,
  projectMembers,
  projects,
  tasks,
} from '@ap/db';
import type {
  AttachmentDto,
  CreateProjectInput,
  PrincipalRef,
  ProjectDto,
  ProjectStatus,
  UpdateProjectInput,
} from '@ap/shared';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, scopeWhere } from './access';
import { AttachmentsService } from './attachments.service';
import { asRef, assertAssignable, iso, isUniqueViolation, pref } from './common';

const count = (q: SQL) => sql<number>`(${q})::int`;

@Injectable()
export class ProjectsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly files: AttachmentsService,
  ) {}

  private async query(where: SQL | undefined): Promise<ProjectDto[]> {
    const rows = await this.db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        description: projects.descriptionMd,
        status: projects.status,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
        lead: pref(principals),
        tasks: count(
          sql`select count(*) from ${tasks} where ${tasks.projectId} = ${projects.id} and ${tasks.deletedAt} is null`,
        ),
        done: count(
          sql`select count(*) from ${tasks} where ${tasks.projectId} = ${projects.id} and ${tasks.deletedAt} is null and ${tasks.status} = 'done'`,
        ),
        notes: count(
          sql`select count(*) from ${notes} where ${notes.projectId} = ${projects.id} and ${notes.deletedAt} is null`,
        ),
        files: count(
          sql`select count(*) from ${attachments} where ${attachments.ownerType} = 'project' and ${attachments.ownerId} = ${projects.id} and ${attachments.deletedAt} is null`,
        ),
      })
      .from(projects)
      .leftJoin(principals, eq(principals.id, projects.leadId))
      .where(and(isNull(projects.deletedAt), where))
      .orderBy(asc(projects.key));
    const members = await this.members(rows.map((r) => r.id));
    return rows.map(({ tasks: t, done, notes: n, files, createdAt, updatedAt, lead, ...r }) => ({
      ...r,
      lead: asRef(lead),
      members: members.get(r.id) ?? [],
      stats: { tasks: t, done, notes: n, files },
      createdAt: iso(createdAt),
      updatedAt: iso(updatedAt),
    }));
  }

  private async members(ids: string[]): Promise<Map<string, PrincipalRef[]>> {
    const out = new Map<string, PrincipalRef[]>();
    if (!ids.length) return out;
    const rows = await this.db
      .select({ projectId: projectMembers.projectId, p: pref(principals) })
      .from(projectMembers)
      .innerJoin(principals, eq(principals.id, projectMembers.principalId))
      .where(inArray(projectMembers.projectId, ids))
      .orderBy(asc(principals.displayName));
    for (const r of rows) out.set(r.projectId, [...(out.get(r.projectId) ?? []), r.p]);
    return out;
  }

  private scope(actor: Actor) {
    return scopeWhere(actor, { projectId: projects.id, leadId: projects.leadId });
  }

  list(actor: Actor, status?: ProjectStatus): Promise<ProjectDto[]> {
    assertCan(actor, 'projects', 'read');
    return this.query(and(status ? eq(projects.status, status) : undefined, this.scope(actor)));
  }

  async get(actor: Actor, key: string): Promise<ProjectDto> {
    assertCan(actor, 'projects', 'read');
    const [p] = await this.query(and(eq(projects.key, key), this.scope(actor)));
    if (!p) throw new NotFoundException(`Nie znaleziono projektu ${key}`);
    return p;
  }

  /** Projekt do zapisu: istnieje i nie jest w koszu. */
  async findRow(db: DbOrTx, key: string) {
    const [p] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.key, key), isNull(projects.deletedAt)));
    if (!p) throw new NotFoundException(`Nie znaleziono projektu ${key}`);
    return p;
  }

  /** Projekt do zapisu w zakresie aktora (poza zakresem agenta: 404). */
  async findForActor(db: DbOrTx, actor: Actor, key: string) {
    const p = await this.findRow(db, key);
    assertInScope(actor, { projectId: p.id, leadId: p.leadId }, `Nie znaleziono projektu ${key}`);
    return p;
  }

  async attachments(actor: Actor, key: string): Promise<AttachmentDto[]> {
    assertCan(actor, 'projects', 'read');
    assertCan(actor, 'files', 'read');
    const p = await this.findForActor(this.db, actor, key);
    return (await this.files.listFor('project', [p.id])).get(p.id) ?? [];
  }

  private async setMembers(tx: DbOrTx, projectId: string, ids: string[]) {
    await tx.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    const unique = [...new Set(ids)];
    if (unique.length)
      await tx.insert(projectMembers).values(unique.map((principalId) => ({ projectId, principalId })));
  }

  async create(user: Actor, input: CreateProjectInput): Promise<ProjectDto> {
    assertCan(user, 'projects', 'create');
    const leadScope = user.kind === 'agent' && user.scope.mode === 'lead' ? user.scope.leadId : undefined;
    // Domyślnie liderem jest twórca; agent w zakresie „projekty lidera” zakłada projekty temu liderowi.
    const leadId =
      input.leadId !== undefined
        ? input.leadId
        : leadScope !== undefined
          ? leadScope
          : user.kind === 'user'
            ? user.id
            : null;
    if (leadScope !== undefined && leadId !== leadScope)
      throw new ForbiddenException('Agent może zakładać projekty tylko z liderem ze swojego zakresu');
    let createdId = '';
    try {
      await this.db.transaction(async (tx) => {
        await assertAssignable(tx, [leadId, ...(input.memberIds ?? [])]);
        const [p] = await tx
          .insert(projects)
          .values({
            key: input.key,
            name: input.name,
            descriptionMd: input.description,
            leadId,
            createdBy: user.id,
            updatedBy: user.id,
          })
          .returning({ id: projects.id });
        createdId = p!.id;
        await this.setMembers(tx, p!.id, [user.id, ...(leadId ? [leadId] : []), ...(input.memberIds ?? [])]);
        // Agent z listą projektów dostaje dostęp do projektu, który sam założył.
        if (user.kind === 'agent' && user.scope.mode === 'projects')
          await tx.insert(agentProjects).values({ agentId: user.id, projectId: p!.id });
        await this.audit.record(tx, {
          type: 'project.created',
          actorId: user.id,
          objectType: 'project',
          objectId: p!.id,
          projectId: p!.id,
          data: { key: input.key, name: input.name },
        });
      });
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(`Klucz projektu ${input.key} jest już zajęty (sprawdź też kosz)`);
      throw e;
    }
    if (user.kind === 'agent' && user.scope.mode === 'projects') user.scope.projectIds.push(createdId);
    return this.get(user, input.key);
  }

  async update(user: Actor, key: string, input: UpdateProjectInput): Promise<ProjectDto> {
    assertCan(user, 'projects', 'update');
    if (
      user.kind === 'agent' &&
      user.scope.mode === 'lead' &&
      input.leadId !== undefined &&
      input.leadId !== user.scope.leadId
    )
      throw new ForbiddenException('Agent nie może przekazać projektu liderowi spoza swojego zakresu');
    await this.db.transaction(async (tx) => {
      const p = await this.findForActor(tx, user, key);
      await assertAssignable(tx, [input.leadId, ...(input.memberIds ?? [])]);
      const diff: Record<string, unknown> = {};
      if (input.name !== undefined && input.name !== p.name) diff.name = [p.name, input.name];
      if (input.status !== undefined && input.status !== p.status) diff.status = [p.status, input.status];
      if (input.leadId !== undefined && input.leadId !== p.leadId) diff.leadId = [p.leadId, input.leadId];
      if (input.description !== undefined && input.description !== p.descriptionMd) diff.description = true;
      await tx
        .update(projects)
        .set({
          name: input.name,
          descriptionMd: input.description,
          leadId: input.leadId,
          status: input.status,
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, p.id));
      if (input.memberIds) {
        const lead = input.leadId === undefined ? p.leadId : input.leadId;
        await this.setMembers(tx, p.id, [...input.memberIds, ...(lead ? [lead] : [])]);
        diff.members = true;
      }
      await this.audit.record(tx, {
        type: 'project.updated',
        actorId: user.id,
        objectType: 'project',
        objectId: p.id,
        projectId: p.id,
        data: { key, ...diff },
      });
    });
    return this.get(user, key);
  }

  async remove(user: Actor, key: string): Promise<void> {
    const p = await this.findForActor(this.db, user, key);
    assertCanDelete(user, 'projects', { createdBy: p.createdBy, leadId: p.leadId });
    await this.db.transaction(async (tx) => {
      await tx
        .update(projects)
        .set({ deletedAt: new Date(), deletedBy: user.id })
        .where(eq(projects.id, p.id));
      await this.audit.record(tx, {
        type: 'project.deleted',
        actorId: user.id,
        objectType: 'project',
        objectId: p.id,
        projectId: p.id,
        data: { key },
      });
    });
  }
}
