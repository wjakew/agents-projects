import {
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
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { AttachmentsService } from './attachments.service';
import {
  asRef,
  assertAssignable,
  assertCanDelete,
  assertCanWrite,
  iso,
  isUniqueViolation,
  pref,
} from './common';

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

  list(status?: ProjectStatus): Promise<ProjectDto[]> {
    return this.query(status ? eq(projects.status, status) : undefined);
  }

  async get(key: string): Promise<ProjectDto> {
    const [p] = await this.query(eq(projects.key, key));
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

  async attachments(key: string): Promise<AttachmentDto[]> {
    const p = await this.findRow(this.db, key);
    return (await this.files.listFor('project', [p.id])).get(p.id) ?? [];
  }

  private async setMembers(tx: DbOrTx, projectId: string, ids: string[]) {
    await tx.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    const unique = [...new Set(ids)];
    if (unique.length)
      await tx.insert(projectMembers).values(unique.map((principalId) => ({ projectId, principalId })));
  }

  async create(user: AuthUser, input: CreateProjectInput): Promise<ProjectDto> {
    assertCanWrite(user);
    const leadId = input.leadId === undefined ? user.id : input.leadId;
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
        await this.setMembers(tx, p!.id, [user.id, ...(leadId ? [leadId] : []), ...(input.memberIds ?? [])]);
        await this.audit.record(tx, {
          type: 'project.created',
          actorId: user.id,
          objectType: 'project',
          objectId: p!.id,
          data: { key: input.key, name: input.name },
        });
      });
    } catch (e) {
      if (isUniqueViolation(e))
        throw new ConflictException(`Klucz projektu ${input.key} jest już zajęty (sprawdź też kosz)`);
      throw e;
    }
    return this.get(input.key);
  }

  async update(user: AuthUser, key: string, input: UpdateProjectInput): Promise<ProjectDto> {
    assertCanWrite(user);
    await this.db.transaction(async (tx) => {
      const p = await this.findRow(tx, key);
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
        data: diff,
      });
    });
    return this.get(key);
  }

  async remove(user: AuthUser, key: string): Promise<void> {
    const p = await this.findRow(this.db, key);
    assertCanDelete(user, { createdBy: p.createdBy, leadId: p.leadId });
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
        data: { key },
      });
    });
  }
}
