import { artifacts, artifactVersions, type Db, type DbOrTx, principals, projects, tasks } from '@ap/db';
import {
  type ArtifactDto,
  type ArtifactListItemDto,
  type ArtifactListQuery,
  type ArtifactVersionDto,
  type CreateArtifactInput,
  type UpdateArtifactInput,
  utf8Bytes,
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
import { asRef, iso, likeEscape, nextNumber, pref } from './common';
import { ProjectsService } from './projects.service';
import { TasksService } from './tasks.service';

const creator = alias(principals, 'creator');
const updater = alias(principals, 'updater');
const vAuthor = alias(principals, 'v_author');

type Row = Awaited<ReturnType<ArtifactsService['row']>>;

/**
 * Artefakty (ADR-019): strony HTML z wynikami pracy agentów, wersjonowane. Ludzie widzą wszystkie;
 * agenci według macierzy i zakresu (projekt artefaktu). Tryb draft ich nie dotyczy: artefakt jest
 * własnym wynikiem agenta i nie zmienia cudzych danych. Nową wersję zapisuje autor albo administrator.
 */
@Injectable()
export class ArtifactsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly projectsSvc: ProjectsService,
    private readonly tasksSvc: TasksService,
  ) {}

  private select(db: DbOrTx = this.db) {
    return db
      .select({
        id: artifacts.id,
        key: artifacts.key,
        title: artifacts.title,
        description: artifacts.description,
        version: artifacts.version,
        size: artifacts.size,
        createdAt: artifacts.createdAt,
        updatedAt: artifacts.updatedAt,
        createdById: artifacts.createdBy,
        projectId: artifacts.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        leadId: projects.leadId,
        taskId: artifacts.taskId,
        taskKey: tasks.key,
        taskTitle: tasks.title,
        createdBy: pref(creator),
        updatedBy: pref(updater),
      })
      .from(artifacts)
      .leftJoin(projects, eq(projects.id, artifacts.projectId))
      .leftJoin(tasks, and(eq(tasks.id, artifacts.taskId), isNull(tasks.deletedAt)))
      .leftJoin(creator, eq(creator.id, artifacts.createdBy))
      .leftJoin(updater, eq(updater.id, artifacts.updatedBy))
      .$dynamic();
  }

  private visible(): SQL {
    return and(isNull(artifacts.deletedAt), isNull(projects.deletedAt))!;
  }

  private item(r: Row): ArtifactListItemDto {
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      description: r.description,
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      task: r.taskKey ? { key: r.taskKey, title: r.taskTitle! } : null,
      version: r.version,
      size: r.size,
      createdBy: asRef(r.createdBy),
      updatedBy: asRef(r.updatedBy),
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
    };
  }

  async list(actor: Actor, q: ArtifactListQuery): Promise<ArtifactListItemDto[]> {
    assertCan(actor, 'artifacts', 'read');
    const where: (SQL | undefined)[] = [
      this.visible(),
      scopeWhere(actor, { projectId: artifacts.projectId, leadId: projects.leadId }),
    ];
    if (q.project === 'none') where.push(isNull(artifacts.projectId));
    else if (q.project) {
      const p = await this.projectsSvc.findForActor(this.db, actor, q.project.toUpperCase());
      where.push(eq(artifacts.projectId, p.id));
    }
    if (q.task) where.push(eq(tasks.key, q.task));
    if (q.author) where.push(eq(artifacts.createdBy, q.author));
    if (q.q)
      where.push(
        or(
          ilike(artifacts.title, likeEscape(q.q)),
          ilike(artifacts.description, likeEscape(q.q)),
          eq(artifacts.key, q.q.toUpperCase()),
          sql`${artifacts.search} @@ plainto_tsquery('simple', ${q.q})`,
        ),
      );
    const rows = await this.select()
      .where(and(...where))
      .orderBy(desc(artifacts.updatedAt))
      .limit(q.limit);
    return rows.map((r) => this.item(r));
  }

  /** Artefakt widoczny dla aktora (404 poza zakresem). */
  async row(actor: Actor, key: string, db: DbOrTx = this.db, forUpdate = false) {
    let q = this.select(db)
      .where(and(eq(artifacts.key, key), this.visible()))
      .limit(1);
    if (forUpdate) q = q.for('update', { of: artifacts });
    const [r] = await q;
    if (!r) throw new NotFoundException(`Nie znaleziono artefaktu ${key}`);
    assertInScope(actor, { projectId: r.projectId, leadId: r.leadId }, `Nie znaleziono artefaktu ${key}`);
    return r;
  }

  private canEdit(actor: Actor, r: { createdById: string | null }): boolean {
    if (actor.kind === 'user')
      return actor.role === 'admin' || (actor.role !== 'viewer' && actor.id === r.createdById);
    return !!actor.permissions.artifacts?.includes('update') && actor.id === r.createdById;
  }

  private canDelete(actor: Actor, r: { createdById: string | null; leadId: string | null }): boolean {
    try {
      assertCanDelete(actor, 'artifacts', { createdBy: r.createdById, leadId: r.leadId });
      return true;
    } catch {
      return false;
    }
  }

  async versions(artifactId: string): Promise<ArtifactVersionDto[]> {
    const rows = await this.db
      .select({
        version: artifactVersions.version,
        size: artifactVersions.size,
        createdAt: artifactVersions.createdAt,
        createdBy: pref(vAuthor),
      })
      .from(artifactVersions)
      .leftJoin(vAuthor, eq(vAuthor.id, artifactVersions.createdBy))
      .where(eq(artifactVersions.artifactId, artifactId))
      .orderBy(desc(artifactVersions.version));
    return rows.map((v) => ({ ...v, createdBy: asRef(v.createdBy), createdAt: iso(v.createdAt) }));
  }

  async get(
    actor: Actor,
    key: string,
    opts: { includeHtml?: boolean; version?: number } = {},
  ): Promise<ArtifactDto> {
    assertCan(actor, 'artifacts', 'read');
    const r = await this.row(actor, key);
    const dto: ArtifactDto = {
      ...this.item(r),
      versions: await this.versions(r.id),
      rawUrl: `/api/v1/artifacts/${r.key}/raw`,
      canEdit: this.canEdit(actor, r),
      canDelete: this.canDelete(actor, r),
    };
    if (opts.includeHtml) dto.html = (await this.html(actor, key, opts.version)).html;
    return dto;
  }

  /** HTML wskazanej (domyślnie bieżącej) wersji. */
  async html(
    actor: Actor,
    key: string,
    version?: number,
  ): Promise<{ html: string; version: number; title: string }> {
    assertCan(actor, 'artifacts', 'read');
    const r = await this.row(actor, key);
    const v = version ?? r.version;
    const [row] = await this.db
      .select({ html: artifactVersions.html })
      .from(artifactVersions)
      .where(and(eq(artifactVersions.artifactId, r.id), eq(artifactVersions.version, v)));
    if (!row) throw new NotFoundException(`Artefakt ${key} nie ma wersji ${v}`);
    return { html: row.html, version: v, title: r.title };
  }

  /** Projekt i zadanie z wejścia; zadanie wyznacza projekt. */
  private async links(
    actor: Actor,
    input: { projectKey?: string; taskKey?: string | null },
  ): Promise<{
    projectId: string | null;
    taskId: string | null;
    projectKey: string | null;
    taskKey: string | null;
  }> {
    let projectId: string | null = null;
    let projectKey: string | null = input.projectKey ?? null;
    let taskId: string | null = null;
    if (input.taskKey) {
      const t = await this.tasksSvc.row(actor, input.taskKey);
      taskId = t.id;
      if (input.projectKey && t.projectKey && t.projectKey !== input.projectKey)
        throw new BadRequestException(
          `Zadanie ${input.taskKey} należy do projektu ${t.projectKey}, nie ${input.projectKey}`,
        );
      projectId = t.projectId;
      projectKey = t.projectKey ?? null;
    } else if (input.projectKey) {
      projectId = (await this.projectsSvc.findForActor(this.db, actor, input.projectKey)).id;
    }
    return { projectId, taskId, projectKey, taskKey: input.taskKey ?? null };
  }

  async create(actor: Actor, input: CreateArtifactInput): Promise<ArtifactDto> {
    assertCan(actor, 'artifacts', 'create');
    const l = await this.links(actor, input);
    if (!l.projectId && !inScope(actor, { projectId: null, leadId: null }))
      throw new ForbiddenException(
        'Agent nie ma dostępu do artefaktów bez projektu: podaj projectKey albo taskKey',
      );
    const size = utf8Bytes(input.html);
    const key = await this.db.transaction(async (tx) => {
      const k = `A-${await nextNumber(tx, 'artifact')}`;
      const [a] = await tx
        .insert(artifacts)
        .values({
          key: k,
          projectId: l.projectId,
          taskId: l.taskId,
          title: input.title,
          description: input.description,
          version: 1,
          size,
          createdBy: actor.id,
          updatedBy: actor.id,
        })
        .returning({ id: artifacts.id });
      await tx
        .insert(artifactVersions)
        .values({ artifactId: a!.id, version: 1, html: input.html, size, createdBy: actor.id });
      await this.audit.record(tx, {
        type: 'artifact.created',
        actorId: actor.id,
        objectType: 'artifact',
        objectId: a!.id,
        projectId: l.projectId,
        data: { key: k, title: input.title, projectKey: l.projectKey, taskKey: l.taskKey, version: 1, size },
      });
      return k;
    });
    return this.get(actor, key);
  }

  async update(actor: Actor, key: string, input: UpdateArtifactInput): Promise<ArtifactDto> {
    assertCan(actor, 'artifacts', 'update');
    await this.db.transaction(async (tx) => {
      const cur = await this.row(actor, key, tx, true);
      if (!this.canEdit(actor, cur))
        throw new ForbiddenException('Nową wersję artefaktu zapisuje tylko jego autor albo administrator');
      if (input.baseVersion !== undefined && input.baseVersion !== cur.version)
        throw new ConflictException(
          `Artefakt ${key} ma już wersję ${cur.version} (Ty edytujesz ${input.baseVersion}). Pobierz go ponownie.`,
        );
      const set: Partial<typeof artifacts.$inferInsert> = {};
      const data: Record<string, unknown> = { key };
      if (input.title !== undefined && input.title !== cur.title) {
        set.title = input.title;
        data.title = input.title;
      }
      if (input.description !== undefined && input.description !== cur.description) {
        set.description = input.description;
        data.description = true;
      }
      if (input.taskKey !== undefined && input.taskKey !== cur.taskKey) {
        const l = input.taskKey ? await this.links(actor, { taskKey: input.taskKey }) : null;
        set.taskId = l?.taskId ?? null;
        if (l) set.projectId = l.projectId;
        data.taskKey = input.taskKey;
      }
      if (input.html !== undefined) {
        const [last] = await tx
          .select({ html: artifactVersions.html })
          .from(artifactVersions)
          .where(and(eq(artifactVersions.artifactId, cur.id), eq(artifactVersions.version, cur.version)));
        if (last?.html !== input.html) {
          const version = cur.version + 1;
          const size = utf8Bytes(input.html);
          await tx
            .insert(artifactVersions)
            .values({ artifactId: cur.id, version, html: input.html, size, createdBy: actor.id });
          set.version = version;
          set.size = size;
          data.version = version;
          data.size = size;
        }
      }
      if (Object.keys(set).length === 0) throw new BadRequestException('Brak zmian do zapisania');
      await tx
        .update(artifacts)
        .set({ ...set, updatedBy: actor.id, updatedAt: new Date() })
        .where(eq(artifacts.id, cur.id));
      await this.audit.record(tx, {
        type: 'artifact.updated',
        actorId: actor.id,
        objectType: 'artifact',
        objectId: cur.id,
        projectId: set.projectId !== undefined ? set.projectId : cur.projectId,
        data,
      });
    });
    return this.get(actor, key);
  }

  async remove(actor: Actor, key: string): Promise<void> {
    const cur = await this.row(actor, key);
    assertCanDelete(actor, 'artifacts', { createdBy: cur.createdById, leadId: cur.leadId });
    await this.db.transaction(async (tx) => {
      await tx
        .update(artifacts)
        .set({ deletedAt: new Date(), deletedBy: actor.id })
        .where(eq(artifacts.id, cur.id));
      await this.audit.record(tx, {
        type: 'artifact.deleted',
        actorId: actor.id,
        objectType: 'artifact',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, title: cur.title },
      });
    });
  }

  /** Liczba artefaktów każdego autora (panel agentów). */
  async countsByAuthor(): Promise<Record<string, number>> {
    const rows = await this.db
      .select({ id: artifacts.createdBy, n: sql<number>`count(*)::int` })
      .from(artifacts)
      .where(isNull(artifacts.deletedAt))
      .groupBy(artifacts.createdBy)
      .orderBy(asc(artifacts.createdBy));
    return Object.fromEntries(rows.filter((r) => r.id).map((r) => [r.id!, r.n]));
  }
}
