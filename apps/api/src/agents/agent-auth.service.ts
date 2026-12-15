import { BlockList, isIP } from 'node:net';
import { agentProjects, agents, apiKeys, type Db, principals } from '@ap/db';
import { type AgentPermissions, normalizePermissions } from '@ap/shared';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, lt, or } from 'drizzle-orm';
import type { AgentActor } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { hashApiKey, looksLikeApiKey } from './keys';

/** Ślad użycia zapisujemy najwyżej raz na minutę, żeby agent nie generował zapisu przy każdym żądaniu. */
const TOUCH_AFTER_MS = 60_000;

@Injectable()
export class AgentAuthService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  /**
   * Klucz → agent z uprawnieniami. null dla nieznanego, odwołanego, wygasłego klucza i zawieszonego agenta.
   * Klucz z listą IP z innego adresu: { ipDenied, actor } (agent jest znany, żeby zapisać błąd w jego statystykach).
   */
  async validate(
    secret: string,
    ip?: string,
  ): Promise<AgentActor | { ipDenied: true; actor: AgentActor } | null> {
    if (!looksLikeApiKey(secret)) return null;
    const now = new Date();
    const [row] = await this.db
      .select({
        keyId: apiKeys.id,
        keyPrefix: apiKeys.prefix,
        keyExpiresAt: apiKeys.expiresAt,
        keyLastUsedAt: apiKeys.lastUsedAt,
        allowedIps: apiKeys.allowedIps,
        id: agents.id,
        permissions: agents.permissions,
        scopeMode: agents.scopeMode,
        scopeLeadId: agents.scopeLeadId,
        standalone: agents.includeStandalone,
        mode: agents.mode,
        selfWebhooks: agents.selfWebhooks,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
      })
      .from(apiKeys)
      .innerJoin(agents, eq(agents.id, apiKeys.agentId))
      .innerJoin(principals, eq(principals.id, agents.id))
      .where(
        and(
          eq(apiKeys.secretHash, hashApiKey(this.cfg.API_KEY_PEPPER, secret)),
          isNull(apiKeys.revokedAt),
          or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now)),
          eq(agents.status, 'active'),
        ),
      )
      .limit(1);
    if (!row) return null;
    const projectIds = await this.scopeProjects(row.id, row.scopeMode);
    const actor: AgentActor = {
      kind: 'agent',
      id: row.id,
      name: row.name,
      avatarColor: row.avatarColor,
      keyId: row.keyId,
      keyPrefix: row.keyPrefix,
      keyExpiresAt: row.keyExpiresAt,
      permissions: normalizePermissions(row.permissions as AgentPermissions),
      scope: { mode: row.scopeMode, projectIds, leadId: row.scopeLeadId, standalone: row.standalone },
      mode: row.mode,
      selfWebhooks: row.selfWebhooks,
    };
    if (row.allowedIps.length && !ipAllowed(row.allowedIps, ip)) return { ipDenied: true, actor };
    if (!row.keyLastUsedAt || now.getTime() - row.keyLastUsedAt.getTime() > TOUCH_AFTER_MS) {
      const stale = new Date(now.getTime() - TOUCH_AFTER_MS);
      await this.db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.keyId));
      await this.db
        .update(agents)
        .set({ lastSeenAt: now })
        .where(and(eq(agents.id, row.id), or(isNull(agents.lastSeenAt), lt(agents.lastSeenAt, stale))));
    }
    return actor;
  }

  /** Uprawnienia i zakres aktywnego agenta bez klucza (webhooki, dispatcher). */
  async loadAgent(agentId: string, opts: { includeSuspended?: boolean } = {}): Promise<AgentActor | null> {
    const [row] = await this.db
      .select({
        id: agents.id,
        permissions: agents.permissions,
        scopeMode: agents.scopeMode,
        scopeLeadId: agents.scopeLeadId,
        standalone: agents.includeStandalone,
        mode: agents.mode,
        selfWebhooks: agents.selfWebhooks,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
      })
      .from(agents)
      .innerJoin(principals, eq(principals.id, agents.id))
      .where(
        opts.includeSuspended
          ? eq(agents.id, agentId)
          : and(eq(agents.id, agentId), eq(agents.status, 'active')),
      );
    if (!row) return null;
    return {
      kind: 'agent',
      id: row.id,
      name: row.name,
      avatarColor: row.avatarColor,
      keyId: '',
      keyPrefix: '',
      keyExpiresAt: null,
      permissions: normalizePermissions(row.permissions as AgentPermissions),
      scope: {
        mode: row.scopeMode,
        projectIds: await this.scopeProjects(row.id, row.scopeMode),
        leadId: row.scopeLeadId,
        standalone: row.standalone,
      },
      mode: row.mode,
      selfWebhooks: row.selfWebhooks,
    };
  }

  private async scopeProjects(agentId: string, mode: string): Promise<string[]> {
    if (mode !== 'projects') return [];
    const rows = await this.db
      .select({ id: agentProjects.projectId })
      .from(agentProjects)
      .where(eq(agentProjects.agentId, agentId));
    return rows.map((r) => r.id);
  }
}

/** Adres klienta na liście IP/CIDR klucza. IPv4 zapisany jako IPv6 (::ffff:1.2.3.4) traktujemy jak IPv4. */
/** Pusta lista = dowolny adres. */
export function ipAllowed(rules: string[], ip: string | undefined): boolean {
  if (!rules.length) return true;
  if (!ip) return false;
  const addr = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  const family = isIP(addr);
  if (!family) return false;
  const list = new BlockList();
  for (const r of rules) {
    const [base, bits] = r.split('/');
    const fam = isIP(base!) === 6 ? 'ipv6' : 'ipv4';
    if (bits !== undefined) list.addSubnet(base!, Number(bits), fam);
    else list.addAddress(base!, fam);
  }
  return list.check(addr, family === 6 ? 'ipv6' : 'ipv4');
}
