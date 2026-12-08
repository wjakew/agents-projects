import { agentProjects, agents, apiKeys, type Db, principals } from '@ap/db';
import type { AgentPermissions } from '@ap/shared';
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

  /** Klucz → agent z uprawnieniami. null dla nieznanego, odwołanego, wygasłego klucza i zawieszonego agenta. */
  async validate(secret: string): Promise<AgentActor | null> {
    if (!looksLikeApiKey(secret)) return null;
    const now = new Date();
    const [row] = await this.db
      .select({
        keyId: apiKeys.id,
        keyPrefix: apiKeys.prefix,
        keyExpiresAt: apiKeys.expiresAt,
        keyLastUsedAt: apiKeys.lastUsedAt,
        id: agents.id,
        permissions: agents.permissions,
        scopeMode: agents.scopeMode,
        scopeLeadId: agents.scopeLeadId,
        standalone: agents.includeStandalone,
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
    const projectIds =
      row.scopeMode === 'projects'
        ? (
            await this.db
              .select({ id: agentProjects.projectId })
              .from(agentProjects)
              .where(eq(agentProjects.agentId, row.id))
          ).map((r) => r.id)
        : [];
    if (!row.keyLastUsedAt || now.getTime() - row.keyLastUsedAt.getTime() > TOUCH_AFTER_MS) {
      const stale = new Date(now.getTime() - TOUCH_AFTER_MS);
      await this.db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.keyId));
      await this.db
        .update(agents)
        .set({ lastSeenAt: now })
        .where(and(eq(agents.id, row.id), or(isNull(agents.lastSeenAt), lt(agents.lastSeenAt, stale))));
    }
    return {
      kind: 'agent',
      id: row.id,
      name: row.name,
      avatarColor: row.avatarColor,
      keyId: row.keyId,
      keyPrefix: row.keyPrefix,
      keyExpiresAt: row.keyExpiresAt,
      permissions: row.permissions as AgentPermissions,
      scope: { mode: row.scopeMode, projectIds, leadId: row.scopeLeadId, standalone: row.standalone },
    };
  }
}
