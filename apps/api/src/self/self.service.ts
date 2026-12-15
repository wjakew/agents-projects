import { artifacts, type Db, diagrams, notes, projects, tasks, webhookDeliveries, webhooks } from '@ap/db';
import {
  AGENT_ACTION_LABELS,
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCE_LABELS,
  AGENT_RESOURCES,
  type AgentAction,
  type AgentHealthDto,
  type AgentPermissions,
  type AgentResource,
  agentCapabilities,
  agentSkillMarkdown,
  agentSkillUpdate,
  compareSkillVersion,
  normalizePermissions,
  type PermissionCheckDto,
  type PermissionCheckQuery,
  type PermissionsReportDto,
  permissionsSummary,
  type SkillBundleDto,
  type SkillVersionDto,
  type SkillVersionQuery,
} from '@ap/shared';
import { ForbiddenException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { AgentsService } from '../agents/agents.service';
import type { Actor } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { RedisService } from '../redis/redis.service';
import { APP_VERSION } from '../telemetry';
import { inScope } from '../work/access';
import { DIAGRAM_KEY, NOTE_KEY, PROJECT_KEY, TASK_KEY } from '../work/common';

const DAY = 86_400_000;
const ARTIFACT_KEY = /^A-\d{1,9}$/;

/** Prawa człowieka wynikające z roli, w tej samej postaci co macierz agenta. */
function rolePermissions(role: 'admin' | 'member' | 'viewer'): AgentPermissions {
  return Object.fromEntries(
    AGENT_RESOURCES.map((r) => [
      r,
      role === 'viewer' ? ['read'] : r === 'users' ? ['read'] : [...AGENT_ALLOWED_ACTIONS[r]],
    ]),
  ) as AgentPermissions;
}

interface ObjectInfo {
  type: 'project' | 'task' | 'note' | 'diagram' | 'artifact';
  projectId: string | null;
  leadId: string | null;
  createdBy: string | null;
}

/**
 * Samosprawdzenie agenta: stan usługi, uprawnienia, sprawdzenie konkretnej akcji i skill.
 * Działa także dla ludzi (rola zamiast macierzy), żeby UI i skrypty miały jedno źródło prawdy.
 */
@Injectable()
export class SelfService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly redis: RedisService,
    private readonly agents: AgentsService,
  ) {}

  /** Baza i Redis odpowiadają w 2 s. */
  async checks(): Promise<{ database: boolean; redis: boolean }> {
    const timeout = <T>(p: Promise<T>) =>
      Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000))]);
    const [db, redis] = await Promise.allSettled([
      timeout(this.db.execute(sql`select 1`)),
      timeout(this.redis.client.ping()),
    ]);
    return { database: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
  }

  async health(actor: Actor): Promise<AgentHealthDto> {
    const checks = await this.checks();
    const warnings: string[] = [];
    let keyExpiresInDays: number | null = null;
    if (actor.kind === 'agent') {
      if (actor.keyExpiresAt) {
        keyExpiresInDays = Math.max(0, Math.floor((actor.keyExpiresAt.getTime() - Date.now()) / DAY));
        if (keyExpiresInDays < 7)
          warnings.push(
            `Klucz API wygasa za ${keyExpiresInDays} ${keyExpiresInDays === 1 ? 'dzień' : 'dni'}: poproś administratora o rotację.`,
          );
      }
      if (actor.mode === 'draft')
        warnings.push('Tryb draft: Twoje zmiany są propozycjami i czekają na akceptację człowieka.');
      const p = normalizePermissions(actor.permissions);
      if (!AGENT_RESOURCES.some((r) => p[r].length)) warnings.push('Agent nie ma żadnych uprawnień.');
      if (actor.scope.mode === 'projects' && !actor.scope.projectIds.length && !actor.scope.standalone)
        warnings.push('Zakres agenta nie obejmuje żadnego projektu.');
      warnings.push(...(await this.webhookWarnings(actor.id)));
    }
    const body: AgentHealthDto = {
      status: checks.database && checks.redis ? 'ok' : 'degraded',
      version: APP_VERSION,
      time: new Date().toISOString(),
      checks,
      auth: {
        kind: actor.kind,
        id: actor.id,
        name: actor.name,
        keyPrefix: actor.kind === 'agent' ? actor.keyPrefix : null,
        keyExpiresAt: actor.kind === 'agent' ? (actor.keyExpiresAt?.toISOString() ?? null) : null,
        keyExpiresInDays,
        mode: actor.kind === 'agent' ? actor.mode : null,
      },
      skillVersion: actor.kind === 'agent' ? (await this.skillUpdate(actor)).version : null,
      warnings,
    };
    if (body.status !== 'ok')
      throw new ServiceUnavailableException({ detail: 'Usługa działa częściowo, spróbuj później', ...body });
    return body;
  }

  /** Wyłączone webhooki agenta i nieudane dostarczenia z ostatniej doby. */
  private async webhookWarnings(agentId: string): Promise<string[]> {
    const out: string[] = [];
    const off = await this.db
      .select({ id: webhooks.id, url: webhooks.url, reason: webhooks.disabledReason })
      .from(webhooks)
      .where(and(eq(webhooks.agentId, agentId), eq(webhooks.active, false)));
    for (const w of off)
      out.push(
        `Webhook ${w.url} jest wyłączony${w.reason ? ` (${w.reason})` : ''}: sprawdź odbiornik i włącz go (PATCH /api/v1/webhooks/${w.id} z active: true).`,
      );
    const [f] = await this.db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .where(
        and(
          eq(webhooks.agentId, agentId),
          eq(webhookDeliveries.status, 'failed'),
          gt(webhookDeliveries.createdAt, new Date(Date.now() - DAY)),
        ),
      );
    if (f?.n)
      out.push(
        `${f.n} nieudanych dostarczeń webhooków w ostatniej dobie: sprawdź GET /api/v1/webhooks/{id}/deliveries.`,
      );
    return out;
  }

  async permissions(actor: Actor, q: PermissionCheckQuery): Promise<PermissionsReportDto> {
    const perms =
      actor.kind === 'agent' ? normalizePermissions(actor.permissions) : rolePermissions(actor.role);
    const me = actor.kind === 'agent' ? await this.agents.whoami(actor) : null;
    return {
      kind: actor.kind,
      id: actor.id,
      name: actor.name,
      role: actor.kind === 'user' ? actor.role : null,
      permissions: perms,
      scope: me?.kind === 'agent' ? me.scope : null,
      mode: actor.kind === 'agent' ? actor.mode : null,
      limits:
        actor.kind === 'agent'
          ? { requestsPerMinute: this.cfg.AGENT_RATE_LIMIT, writesPerMinute: this.cfg.AGENT_WRITE_RATE_LIMIT }
          : null,
      key:
        actor.kind === 'agent'
          ? { prefix: actor.keyPrefix, expiresAt: actor.keyExpiresAt?.toISOString() ?? null }
          : null,
      webhooks: me?.kind === 'agent' ? me.webhooks : null,
      summary: permissionsSummary(perms),
      capabilities: agentCapabilities(perms, {
        selfWebhooks: actor.kind === 'agent' ? actor.selfWebhooks : actor.role === 'admin',
      }),
      check: q.check ? await this.check(actor, perms, q.check, q.object) : null,
    };
  }

  private async check(
    actor: Actor,
    perms: AgentPermissions,
    spec: string,
    objectKey: string | undefined,
  ): Promise<PermissionCheckDto> {
    const [resource, action] = spec.split(':') as [AgentResource, AgentAction];
    const label = `${AGENT_RESOURCE_LABELS[resource]} – ${AGENT_ACTION_LABELS[action].toLowerCase()}`;
    const out: PermissionCheckDto = { resource, action, allowed: true, inScope: null, reason: '' };
    if (!AGENT_ALLOWED_ACTIONS[resource].includes(action)) {
      return { ...out, allowed: false, reason: `Akcja „${label}” nie istnieje dla tego typu obiektu.` };
    }
    if (!perms[resource].includes(action)) {
      out.allowed = false;
      out.reason =
        actor.kind === 'agent'
          ? `Brak uprawnienia: ${label}. Poproś administratora o zmianę macierzy uprawnień.`
          : `Rola ${actor.role} nie pozwala na: ${label}.`;
    }
    if (objectKey) {
      const o = await this.resolve(objectKey);
      out.inScope = !!o && inScope(actor, { projectId: o.projectId, leadId: o.leadId });
      if (!out.inScope) {
        out.allowed = false;
        out.reason = `Obiekt ${objectKey} nie istnieje, jest w koszu albo jest poza Twoim zakresem.`;
        return out;
      }
      if (out.allowed && o?.type === 'artifact' && resource === 'artifacts' && action === 'update') {
        const admin = actor.kind === 'user' && actor.role === 'admin';
        if (!admin && o.createdBy !== actor.id) {
          out.allowed = false;
          out.reason = `Artefakt ${objectKey} ma innego autora: nową wersję zapisuje tylko autor albo administrator.`;
          return out;
        }
      }
    }
    if (out.allowed) out.reason = objectKey ? `Możesz: ${label} na ${objectKey}.` : `Możesz: ${label}.`;
    return out;
  }

  /** Projekt i autor obiektu o podanym kluczu (bez sprawdzania uprawnień). */
  private async resolve(key: string): Promise<ObjectInfo | null> {
    const lead = projects.leadId;
    if (PROJECT_KEY.test(key)) {
      const [r] = await this.db
        .select({ id: projects.id, leadId: lead, createdBy: projects.createdBy })
        .from(projects)
        .where(and(eq(projects.key, key), isNull(projects.deletedAt)));
      return r ? { type: 'project', projectId: r.id, leadId: r.leadId, createdBy: r.createdBy } : null;
    }
    const [type, t] = ARTIFACT_KEY.test(key)
      ? (['artifact', artifacts] as const)
      : NOTE_KEY.test(key)
        ? (['note', notes] as const)
        : DIAGRAM_KEY.test(key)
          ? (['diagram', diagrams] as const)
          : TASK_KEY.test(key)
            ? (['task', tasks] as const)
            : [null, null];
    if (!type || !t) return null;
    const [r] = await this.db
      .select({ projectId: t.projectId, leadId: lead, createdBy: t.createdBy })
      .from(t)
      .leftJoin(projects, eq(projects.id, t.projectId))
      .where(and(eq(t.key, key), isNull(t.deletedAt), isNull(projects.deletedAt)));
    return r ? { type, ...r } : null;
  }

  /** Dane agenta do generatora skilla; skill jest przypięty do wersji aplikacji. */
  private async skillOptions(actor: Actor) {
    if (actor.kind !== 'agent')
      throw new ForbiddenException(
        'Skill jest generowany dla agentów: wywołaj ten endpoint kluczem API agenta',
      );
    const me = await this.agents.whoami(actor);
    if (me.kind !== 'agent') throw new Error('unreachable');
    return {
      agent: {
        id: me.id,
        name: me.name,
        description: me.description,
        permissions: normalizePermissions(me.permissions),
        scope: me.scope,
        mode: me.mode,
        selfWebhooks: me.webhooks.selfManaged,
      },
      baseUrl: this.cfg.WEB_ORIGIN,
      appVersion: APP_VERSION,
    };
  }

  async skill(actor: Actor): Promise<string> {
    if (actor.kind === 'user')
      return '# Agents Project\n\nSkill jest generowany dla agentów. Wywołaj ten endpoint kluczem API agenta.\n';
    return agentSkillMarkdown(await this.skillOptions(actor));
  }

  /** Pliki aktualnego skilla bez sekretów (.env, START_PROMPT.md). */
  async skillUpdate(actor: Actor): Promise<SkillBundleDto> {
    return agentSkillUpdate(await this.skillOptions(actor));
  }

  async skillVersion(actor: Actor, q: SkillVersionQuery): Promise<SkillVersionDto> {
    const latest = (await this.skillUpdate(actor)).version;
    return {
      latest,
      appVersion: APP_VERSION,
      current: q.current || null,
      ...compareSkillVersion(q.current, latest),
      bundleUrl: '/api/v1/me/skill/bundle',
    };
  }
}
