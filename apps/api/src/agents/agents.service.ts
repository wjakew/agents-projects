import {
  agentProjects,
  agents,
  apiErrors,
  apiKeys,
  apiUsage,
  artifacts,
  changeRequests,
  type Db,
  type DbOrTx,
  events,
  principals,
  projects,
  users,
  webhookDeliveries,
  webhooks,
} from '@ap/db';
import {
  type AgentDto,
  type AgentPermissions,
  type AgentScopeDto,
  type AgentScopeInput,
  type AgentUsageDto,
  type ApiKeyDto,
  avatarColorFor,
  type CreateAgentInput,
  type CreatedAgentDto,
  type CreatedKeyDto,
  type CreateKeyInput,
  normalizePermissions,
  type RotateKeyInput,
  type UpdateAgentInput,
  type UpdateKeyInput,
  type WhoAmIDto,
} from '@ap/shared';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor, AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { asRef, iso, isoOrNull, pref } from '../work/common';
import { expiryDate, hashApiKey, keyStatus, newApiKey } from './keys';

const owner = alias(principals, 'owner');
const lead = alias(principals, 'lead');

@Injectable()
export class AgentsService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
  ) {}

  // ---------- Odczyt ----------

  private async load(where?: ReturnType<typeof eq>): Promise<AgentDto[]> {
    const rows = await this.db
      .select({
        id: agents.id,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
        description: agents.description,
        status: agents.status,
        permissions: agents.permissions,
        scopeMode: agents.scopeMode,
        standalone: agents.includeStandalone,
        mode: agents.mode,
        lastSeenAt: agents.lastSeenAt,
        createdAt: agents.createdAt,
        owner: pref(owner),
        lead: pref(lead),
      })
      .from(agents)
      .innerJoin(principals, eq(principals.id, agents.id))
      .leftJoin(owner, eq(owner.id, agents.ownerId))
      .leftJoin(lead, eq(lead.id, agents.scopeLeadId))
      .where(where)
      .orderBy(asc(principals.displayName));
    const ids = rows.map((r) => r.id);
    if (!ids.length) return [];
    const day = new Date(Date.now() - 86_400_000);
    const [projs, keys, changes, usage, hooks, proposals, arts] = await Promise.all([
      this.db
        .select({ agentId: agentProjects.agentId, key: projects.key, name: projects.name })
        .from(agentProjects)
        .innerJoin(projects, eq(projects.id, agentProjects.projectId))
        .where(and(inArray(agentProjects.agentId, ids), isNull(projects.deletedAt)))
        .orderBy(asc(projects.key)),
      this.db.select().from(apiKeys).where(inArray(apiKeys.agentId, ids)).orderBy(desc(apiKeys.createdAt)),
      this.db
        .select({ actorId: events.actorId, n: sql<number>`count(*)::int` })
        .from(events)
        .where(and(inArray(events.actorId, ids), gt(events.at, day)))
        .groupBy(events.actorId),
      this.db
        .select({
          agentId: apiUsage.agentId,
          calls: sql<number>`sum(${apiUsage.calls})::int`,
          errors: sql<number>`sum(${apiUsage.errors})::int`,
        })
        .from(apiUsage)
        .where(
          and(
            inArray(apiUsage.agentId, ids),
            gte(apiUsage.hour, sql`date_trunc('hour', now()) - interval '23 hours'`),
          ),
        )
        .groupBy(apiUsage.agentId),
      this.db
        .select({ agentId: webhooks.agentId, n: sql<number>`count(*)::int` })
        .from(webhooks)
        .where(inArray(webhooks.agentId, ids))
        .groupBy(webhooks.agentId),
      this.db
        .select({ agentId: changeRequests.agentId, n: sql<number>`count(*)::int` })
        .from(changeRequests)
        .where(and(inArray(changeRequests.agentId, ids), eq(changeRequests.status, 'pending')))
        .groupBy(changeRequests.agentId),
      this.db
        .select({ agentId: artifacts.createdBy, n: sql<number>`count(*)::int` })
        .from(artifacts)
        .where(and(inArray(artifacts.createdBy, ids), isNull(artifacts.deletedAt)))
        .groupBy(artifacts.createdBy),
    ]);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      avatarColor: r.avatarColor,
      description: r.description,
      status: r.status,
      owner: asRef(r.owner),
      permissions: normalizePermissions(r.permissions as AgentPermissions),
      scope: {
        mode: r.scopeMode,
        projects: projs.filter((p) => p.agentId === r.id).map(({ key, name }) => ({ key, name })),
        lead: asRef(r.lead),
        standalone: r.standalone,
      },
      mode: r.mode,
      pendingProposals: proposals.find((p) => p.agentId === r.id)?.n ?? 0,
      keys: keys.filter((k) => k.agentId === r.id).map((k) => this.keyDto(k)),
      lastSeenAt: isoOrNull(r.lastSeenAt),
      changes24h: changes.find((c) => c.actorId === r.id)?.n ?? 0,
      calls24h: usage.find((u) => u.agentId === r.id)?.calls ?? 0,
      errors24h: usage.find((u) => u.agentId === r.id)?.errors ?? 0,
      webhooks: hooks.find((h) => h.agentId === r.id)?.n ?? 0,
      artifacts: arts.find((a) => a.agentId === r.id)?.n ?? 0,
      createdAt: iso(r.createdAt),
    }));
  }

  private keyDto(k: typeof apiKeys.$inferSelect): ApiKeyDto {
    return {
      id: k.id,
      name: k.name,
      prefix: k.prefix,
      status: keyStatus(k),
      createdAt: iso(k.createdAt),
      expiresAt: isoOrNull(k.expiresAt),
      lastUsedAt: isoOrNull(k.lastUsedAt),
      revokedAt: isoOrNull(k.revokedAt),
      allowedIps: k.allowedIps,
      rotatedFromId: k.rotatedFromId,
    };
  }

  list(): Promise<AgentDto[]> {
    return this.load();
  }

  async get(id: string): Promise<AgentDto> {
    const [a] = await this.load(eq(agents.id, id));
    if (!a) throw new NotFoundException('Nie znaleziono agenta');
    return a;
  }

  // ---------- Zapis ----------

  /** Osoba (aktywny użytkownik) jako właściciel agenta albo lider w zakresie. */
  private async assertActiveUser(tx: DbOrTx, id: string, msg: string) {
    const [u] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, id), eq(users.status, 'active')));
    if (!u) throw new BadRequestException(msg);
  }

  private async applyScope(tx: DbOrTx, agentId: string, s: AgentScopeInput) {
    if (s.mode === 'lead')
      await this.assertActiveUser(tx, s.leadId!, 'Lider musi być aktywnym użytkownikiem');
    let ids: string[] = [];
    if (s.mode === 'projects' && s.projectKeys.length) {
      const keys = [...new Set(s.projectKeys)];
      const found = await tx
        .select({ id: projects.id, key: projects.key })
        .from(projects)
        .where(and(inArray(projects.key, keys), isNull(projects.deletedAt)));
      const missing = keys.filter((k) => !found.some((f) => f.key === k));
      if (missing.length) throw new BadRequestException(`Nie znaleziono projektu: ${missing.join(', ')}`);
      ids = found.map((f) => f.id);
    }
    await tx.delete(agentProjects).where(eq(agentProjects.agentId, agentId));
    if (ids.length) await tx.insert(agentProjects).values(ids.map((projectId) => ({ agentId, projectId })));
    return {
      scopeMode: s.mode,
      scopeLeadId: s.mode === 'lead' ? s.leadId : null,
      includeStandalone: s.standalone,
    };
  }

  private async insertKey(
    tx: DbOrTx,
    agentId: string,
    by: string,
    name: string,
    days: number | null,
    extra: { allowedIps?: string[]; rotatedFromId?: string } = {},
  ) {
    const { secret, prefix } = newApiKey();
    const [k] = await tx
      .insert(apiKeys)
      .values({
        agentId,
        name,
        prefix,
        secretHash: hashApiKey(this.cfg.API_KEY_PEPPER, secret),
        expiresAt: expiryDate(days),
        allowedIps: extra.allowedIps ?? [],
        rotatedFromId: extra.rotatedFromId ?? null,
        createdBy: by,
      })
      .returning();
    await this.audit.record(tx, {
      type: extra.rotatedFromId ? 'agent.key_rotated' : 'agent.key_created',
      actorId: by,
      objectType: 'agent',
      objectId: agentId,
      data: {
        keyId: k!.id,
        prefix,
        expiresAt: isoOrNull(k!.expiresAt),
        ...(extra.rotatedFromId ? { rotatedFromId: extra.rotatedFromId } : {}),
      },
    });
    return { secret, key: this.keyDto(k!) };
  }

  async create(admin: AuthUser, input: CreateAgentInput): Promise<CreatedAgentDto> {
    const { id, secret } = await this.db.transaction(async (tx) => {
      const ownerId = input.ownerId === undefined ? admin.id : input.ownerId;
      if (ownerId) await this.assertActiveUser(tx, ownerId, 'Właściciel musi być aktywnym użytkownikiem');
      const [p] = await tx
        .insert(principals)
        .values({
          kind: 'agent',
          displayName: input.name,
          avatarColor: avatarColorFor(`agent:${input.name}`),
        })
        .returning({ id: principals.id });
      const agentId = p!.id;
      await tx.insert(agents).values({
        id: agentId,
        description: input.description,
        ownerId,
        permissions: input.permissions,
        mode: input.mode,
        createdBy: admin.id,
      });
      const scope = await this.applyScope(tx, agentId, input.scope);
      await tx.update(agents).set(scope).where(eq(agents.id, agentId));
      await this.audit.record(tx, {
        type: 'agent.created',
        actorId: admin.id,
        objectType: 'agent',
        objectId: agentId,
        data: { name: input.name, permissions: input.permissions, scope: input.scope, mode: input.mode },
      });
      const k = await this.insertKey(tx, agentId, admin.id, 'Pierwszy klucz', input.keyExpiresInDays);
      return { id: agentId, secret: k.secret };
    });
    return { agent: await this.get(id), secret };
  }

  async update(admin: AuthUser, id: string, input: UpdateAgentInput): Promise<AgentDto> {
    await this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(agents).where(eq(agents.id, id)).for('update');
      if (!cur) throw new NotFoundException('Nie znaleziono agenta');
      if (input.ownerId)
        await this.assertActiveUser(tx, input.ownerId, 'Właściciel musi być aktywnym użytkownikiem');
      if (input.name !== undefined)
        await tx.update(principals).set({ displayName: input.name }).where(eq(principals.id, id));
      const scope = input.scope ? await this.applyScope(tx, id, input.scope) : {};
      await tx
        .update(agents)
        .set({
          description: input.description,
          ownerId: input.ownerId,
          status: input.status,
          permissions: input.permissions,
          mode: input.mode,
          ...scope,
          updatedAt: new Date(),
        })
        .where(eq(agents.id, id));
      const changed = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      await this.audit.record(tx, {
        type: input.status && input.status !== cur.status ? `agent.${input.status}` : 'agent.updated',
        actorId: admin.id,
        objectType: 'agent',
        objectId: id,
        data: changed,
      });
    });
    return this.get(id);
  }

  async createKey(admin: AuthUser, agentId: string, input: CreateKeyInput): Promise<CreatedKeyDto> {
    await this.get(agentId);
    return this.db.transaction((tx) =>
      this.insertKey(tx, agentId, admin.id, input.name, input.expiresInDays, {
        allowedIps: input.allowedIps,
      }),
    );
  }

  private async activeKey(tx: DbOrTx, agentId: string, keyId: string) {
    const [k] = await tx
      .select()
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.id, keyId),
          eq(apiKeys.agentId, agentId),
          isNull(apiKeys.revokedAt),
          or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
        ),
      )
      .for('update');
    if (!k) throw new NotFoundException('Nie znaleziono aktywnego klucza');
    return k;
  }

  /** Nazwa i lista dozwolonych adresów IP. */
  async updateKey(admin: AuthUser, agentId: string, keyId: string, input: UpdateKeyInput): Promise<AgentDto> {
    await this.db.transaction(async (tx) => {
      const k = await this.activeKey(tx, agentId, keyId);
      await tx
        .update(apiKeys)
        .set({ name: input.name ?? k.name, allowedIps: input.allowedIps ?? k.allowedIps })
        .where(eq(apiKeys.id, k.id));
      await this.audit.record(tx, {
        type: 'agent.key_updated',
        actorId: admin.id,
        objectType: 'agent',
        objectId: agentId,
        data: { keyId, prefix: k.prefix, ...input },
      });
    });
    return this.get(agentId);
  }

  /**
   * Rotacja: nowy klucz z tą samą nazwą i listą IP. Stary działa jeszcze przez okres przejściowy
   * (żeby podmienić klucz w agencie bez przestoju), przy 0 h jest odwoływany od razu.
   */
  async rotateKey(
    admin: AuthUser,
    agentId: string,
    keyId: string,
    input: RotateKeyInput,
  ): Promise<CreatedKeyDto> {
    await this.get(agentId);
    return this.db.transaction(async (tx) => {
      const old = await this.activeKey(tx, agentId, keyId);
      const now = new Date();
      if (input.graceHours === 0)
        await tx.update(apiKeys).set({ revokedAt: now }).where(eq(apiKeys.id, old.id));
      else {
        const graceEnd = new Date(now.getTime() + input.graceHours * 3_600_000);
        const expiresAt = old.expiresAt && old.expiresAt < graceEnd ? old.expiresAt : graceEnd;
        // Przypomnienie o wygasaniu nie dotyczy klucza, który i tak zastąpiono.
        await tx.update(apiKeys).set({ expiresAt, expiryNotifiedAt: now }).where(eq(apiKeys.id, old.id));
      }
      return this.insertKey(tx, agentId, admin.id, old.name, input.expiresInDays, {
        allowedIps: old.allowedIps,
        rotatedFromId: old.id,
      });
    });
  }

  // ---------- Dashboard ----------

  async usage(agentId: string, days: 1 | 7 | 30): Promise<AgentUsageDto> {
    await this.get(agentId);
    const unit = days === 1 ? 'hour' : 'day';
    const since = sql`date_trunc(${unit}, now()) - ${`${days === 1 ? 23 : days - 1} ${unit}s`}::interval`;
    const bucket = sql<Date>`date_trunc(${unit}, ${apiUsage.hour})`;
    const [series, byKey, recent, changes, hooks] = await Promise.all([
      this.db.execute<{ at: Date; calls: number; errors: number }>(sql`
        select g.at, coalesce(sum(u.calls), 0)::int as calls, coalesce(sum(u.errors), 0)::int as errors
        from generate_series(${since}, date_trunc(${unit}, now()), ${`1 ${unit}`}::interval) as g(at)
        left join ${apiUsage} u on u.agent_id = ${agentId} and date_trunc(${unit}, u.hour) = g.at
        group by g.at order by g.at`),
      this.db
        .select({
          keyId: apiKeys.id,
          prefix: apiKeys.prefix,
          name: apiKeys.name,
          calls: sql<number>`sum(${apiUsage.calls})::int`,
          errors: sql<number>`sum(${apiUsage.errors})::int`,
        })
        .from(apiUsage)
        .innerJoin(apiKeys, eq(apiKeys.id, apiUsage.keyId))
        .where(and(eq(apiUsage.agentId, agentId), gte(bucket, since)))
        .groupBy(apiKeys.id, apiKeys.prefix, apiKeys.name)
        .orderBy(desc(sql`sum(${apiUsage.calls})`)),
      this.db
        .select({
          at: apiErrors.at,
          method: apiErrors.method,
          path: apiErrors.path,
          status: apiErrors.status,
          detail: apiErrors.detail,
          keyPrefix: apiKeys.prefix,
        })
        .from(apiErrors)
        .leftJoin(apiKeys, eq(apiKeys.id, apiErrors.keyId))
        .where(and(eq(apiErrors.agentId, agentId), gte(apiErrors.at, since)))
        .orderBy(desc(apiErrors.at))
        .limit(20),
      this.db.$count(events, and(eq(events.actorId, agentId), gte(events.at, since))),
      this.db
        .select({ status: webhookDeliveries.status, n: sql<number>`count(*)::int` })
        .from(webhookDeliveries)
        .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
        .where(and(eq(webhooks.agentId, agentId), gte(webhookDeliveries.createdAt, since)))
        .groupBy(webhookDeliveries.status),
    ]);
    const points = series.rows.map((r) => ({ at: iso(new Date(r.at)), calls: r.calls, errors: r.errors }));
    const hook = (s: string) => hooks.find((h) => h.status === s)?.n ?? 0;
    return {
      days,
      calls: points.reduce((a, p) => a + p.calls, 0),
      errors: points.reduce((a, p) => a + p.errors, 0),
      changes,
      series: points,
      byKey,
      recentErrors: recent.map((e) => ({ ...e, at: iso(e.at) })),
      webhooks: { succeeded: hook('succeeded'), failed: hook('failed'), pending: hook('pending') },
    };
  }

  async revokeKey(admin: AuthUser, agentId: string, keyId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [k] = await tx
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.agentId, agentId), isNull(apiKeys.revokedAt)))
        .returning();
      if (!k) throw new NotFoundException('Nie znaleziono aktywnego klucza');
      await this.audit.record(tx, {
        type: 'agent.key_revoked',
        actorId: admin.id,
        objectType: 'agent',
        objectId: agentId,
        data: { keyId, prefix: k.prefix },
      });
    });
  }

  // ---------- Kim jestem ----------

  async whoami(actor: Actor): Promise<WhoAmIDto> {
    if (actor.kind === 'user')
      return { kind: 'user', id: actor.id, name: actor.name, email: actor.email, role: actor.role };
    const a = await this.get(actor.id);
    const scope: AgentScopeDto = a.scope;
    return {
      kind: 'agent',
      id: a.id,
      name: a.name,
      description: a.description,
      permissions: a.permissions,
      scope,
      mode: a.mode,
      key: { prefix: actor.keyPrefix, expiresAt: isoOrNull(actor.keyExpiresAt) },
    };
  }
}
