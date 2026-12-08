import {
  agentProjects,
  agents,
  apiKeys,
  type Db,
  type DbOrTx,
  events,
  principals,
  projects,
  users,
} from '@ap/db';
import {
  type AgentDto,
  type AgentPermissions,
  type AgentScopeDto,
  type AgentScopeInput,
  type ApiKeyDto,
  avatarColorFor,
  type CreateAgentInput,
  type CreatedAgentDto,
  type CreatedKeyDto,
  type CreateKeyInput,
  type UpdateAgentInput,
  type WhoAmIDto,
} from '@ap/shared';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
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
    const [projs, keys, changes] = await Promise.all([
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
        .where(and(inArray(events.actorId, ids), gt(events.at, new Date(Date.now() - 86_400_000))))
        .groupBy(events.actorId),
    ]);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      avatarColor: r.avatarColor,
      description: r.description,
      status: r.status,
      owner: asRef(r.owner),
      permissions: r.permissions as AgentPermissions,
      scope: {
        mode: r.scopeMode,
        projects: projs.filter((p) => p.agentId === r.id).map(({ key, name }) => ({ key, name })),
        lead: asRef(r.lead),
        standalone: r.standalone,
      },
      keys: keys.filter((k) => k.agentId === r.id).map((k) => this.keyDto(k)),
      lastSeenAt: isoOrNull(r.lastSeenAt),
      changes24h: changes.find((c) => c.actorId === r.id)?.n ?? 0,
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

  private async insertKey(tx: DbOrTx, agentId: string, by: string, name: string, days: number | null) {
    const { secret, prefix } = newApiKey();
    const [k] = await tx
      .insert(apiKeys)
      .values({
        agentId,
        name,
        prefix,
        secretHash: hashApiKey(this.cfg.API_KEY_PEPPER, secret),
        expiresAt: expiryDate(days),
        createdBy: by,
      })
      .returning();
    await this.audit.record(tx, {
      type: 'agent.key_created',
      actorId: by,
      objectType: 'agent',
      objectId: agentId,
      data: { keyId: k!.id, prefix, expiresAt: isoOrNull(k!.expiresAt) },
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
        createdBy: admin.id,
      });
      const scope = await this.applyScope(tx, agentId, input.scope);
      await tx.update(agents).set(scope).where(eq(agents.id, agentId));
      await this.audit.record(tx, {
        type: 'agent.created',
        actorId: admin.id,
        objectType: 'agent',
        objectId: agentId,
        data: { name: input.name, permissions: input.permissions, scope: input.scope },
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
      this.insertKey(tx, agentId, admin.id, input.name, input.expiresInDays),
    );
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
      key: { prefix: actor.keyPrefix, expiresAt: isoOrNull(actor.keyExpiresAt) },
    };
  }
}
