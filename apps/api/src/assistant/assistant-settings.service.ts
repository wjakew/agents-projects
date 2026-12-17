import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { agents, assistantRuns, assistantSettings, type Db, type DbOrTx, principals } from '@ap/db';
import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentPermissions,
  ASSISTANT_PROVIDER_INFO,
  type AssistantConnectionInput,
  type AssistantProvider,
  type AssistantSettingsDto,
  type Role,
  type UpdateAssistantSettingsInput,
} from '@ap/shared';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { isoOrNull } from '../work/common';
import { builtinAssistantId, resetBuiltinAssistantCache } from './assistant-queue';
import { createProvider, type LlmProvider } from './providers';

export type AssistantSettingsRow = typeof assistantSettings.$inferSelect;
const ROW_ID = 1;
/** Worker i inne instancje API widzą zmianę ustawień najpóźniej po tym czasie. */
const CACHE_MS = 15_000;

/** AES-256-GCM z kluczem z API_KEY_PEPPER (osobny kontekst HKDF niż SMTP, TOTP i APNs). */
const boxKey = (pepper: string) =>
  Buffer.from(hkdfSync('sha256', pepper, 'ap-assistant', 'provider-key-v1', 32));
export function sealKey(pepper: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', boxKey(pepper), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct]
    .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
    .join('.');
}
export function openKey(pepper: string, sealed: string): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Nieznany format zapisanego klucza dostawcy');
  const d = createDecipheriv('aes-256-gcm', boxKey(pepper), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}
/** Ostatnie 4 znaki klucza do rozpoznania w panelu („…a9F2”). */
export const keyHint = (k: string) => `…${k.slice(-4)}`;

/** Agent AI ma pełną macierz: o dostępie decyduje osoba, w której imieniu działa (ADR-029). */
const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

/** Mikrodolary (1e-6 USD) za tokeny według cen z ustawień (centy za milion tokenów). */
export function costMicro(
  s: Pick<AssistantSettingsRow, 'priceInputCents' | 'priceOutputCents' | 'priceCachedCents'>,
  u: { input: number; cached: number; output: number },
): number {
  return Math.round(
    (u.input * s.priceInputCents + u.cached * s.priceCachedCents + u.output * s.priceOutputCents) / 100,
  );
}
export const microToUsd = (m: number) => Math.round(m / 100) / 10_000;
const usdToCents = (usd: number) => Math.round(usd * 100);
const centsToUsd = (c: number) => c / 100;

export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Ustawienia Agenta AI (jeden wiersz), klucz dostawcy i wbudowana tożsamość (principal). */
@Injectable()
export class AssistantSettingsService {
  private cache: { at: number; row: AssistantSettingsRow } | null = null;

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
  ) {}

  async row(tx: DbOrTx = this.db): Promise<AssistantSettingsRow> {
    const [r] = await tx.select().from(assistantSettings).where(eq(assistantSettings.id, ROW_ID)).limit(1);
    if (r) return r;
    await tx.insert(assistantSettings).values({ id: ROW_ID }).onConflictDoNothing();
    const [created] = await tx
      .select()
      .from(assistantSettings)
      .where(eq(assistantSettings.id, ROW_ID))
      .limit(1);
    return created!;
  }

  async cached(): Promise<AssistantSettingsRow> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.row;
    const row = await this.row();
    this.cache = { at: Date.now(), row };
    return row;
  }

  invalidate() {
    this.cache = null;
  }

  principalId(): Promise<string | null> {
    return builtinAssistantId(this.db);
  }

  async monthCostMicro(tx: DbOrTx = this.db): Promise<number> {
    const [r] = await tx
      .select({ c: sql<string>`coalesce(sum(${assistantRuns.costMicro}), 0)` })
      .from(assistantRuns)
      .where(gte(assistantRuns.createdAt, monthStart()));
    return Number(r?.c ?? 0);
  }

  async dto(r: AssistantSettingsRow): Promise<AssistantSettingsDto> {
    return {
      enabled: r.enabled,
      provider: r.provider as AssistantProvider,
      model: r.model,
      baseUrl: r.baseUrl,
      apiKeySet: !!r.apiKeyEnc,
      apiKeyHint: r.apiKeyHint,
      displayName: r.displayName,
      instructions: r.instructions,
      allowedRoles: r.allowedRoles as Role[],
      mentionsEnabled: r.mentionsEnabled,
      answerAgents: r.answerAgents,
      monthlyBudgetUsd: centsToUsd(r.monthlyBudgetCents),
      dailyRequestsPerUser: r.dailyRequestsPerUser,
      maxSteps: r.maxSteps,
      maxWritesPerRun: r.maxWritesPerRun,
      priceInputUsd: centsToUsd(r.priceInputCents),
      priceOutputUsd: centsToUsd(r.priceOutputCents),
      priceCachedUsd: centsToUsd(r.priceCachedCents),
      retentionDays: r.retentionDays,
      lastTestAt: isoOrNull(r.lastTestAt),
      lastTestOk: r.lastTestOk,
      lastError: r.lastError,
      monthCostUsd: microToUsd(await this.monthCostMicro()),
      principalId: await this.principalId(),
      updatedAt: isoOrNull(r.updatedAt),
    };
  }

  async get(): Promise<AssistantSettingsDto> {
    return this.dto(await this.row());
  }

  /** Klucz z formularza albo zapisany (pusty, gdy zgodny dostawca nie wymaga klucza, np. Ollama). */
  apiKey(r: AssistantSettingsRow, input?: AssistantConnectionInput): string {
    if (input?.apiKey) return input.apiKey;
    if (!r.apiKeyEnc) return '';
    try {
      return openKey(this.cfg.API_KEY_PEPPER, r.apiKeyEnc);
    } catch {
      throw new BadRequestException(
        'Nie da się odczytać zapisanego klucza (zmieniony API_KEY_PEPPER?): wpisz go ponownie',
      );
    }
  }

  /** Dostawca z ustawień albo z formularza (test przed zapisem). */
  provider(r: AssistantSettingsRow, input?: AssistantConnectionInput): LlmProvider {
    const provider = (input?.provider ?? r.provider) as AssistantProvider;
    const sameProvider = !input || input.provider === r.provider;
    const key = input?.apiKey || (sameProvider ? this.apiKey(r) : '');
    if (!key && provider !== 'compatible')
      throw new BadRequestException(`Podaj klucz API dostawcy ${ASSISTANT_PROVIDER_INFO[provider].label}`);
    return createProvider({
      provider,
      model: input?.model ?? r.model,
      baseUrl: (input ? input.baseUrl : r.baseUrl) || null,
      apiKey: key,
    });
  }

  /**
   * Wbudowana tożsamość Agenta AI (principal kind=agent, builtin): autor odpowiedzi, cel @wzmianek.
   * Tworzona przy pierwszym zapisie ustawień; nazwa idzie za ustawieniami.
   */
  async ensurePrincipal(tx: DbOrTx, name: string, by: string): Promise<string> {
    const [cur] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.builtin, true)).limit(1);
    if (cur) {
      await tx.update(principals).set({ displayName: name }).where(eq(principals.id, cur.id));
      return cur.id;
    }
    const [p] = await tx
      .insert(principals)
      .values({ kind: 'agent', displayName: name, avatarColor: '#6e5dc6' })
      .returning({ id: principals.id });
    await tx.insert(agents).values({
      id: p!.id,
      description: 'Wbudowany asystent: działa w imieniu osoby, która go poprosiła (ADR-029).',
      ownerId: null,
      permissions: FULL,
      scopeMode: 'all',
      includeStandalone: true,
      selfWebhooks: false,
      builtin: true,
      createdBy: by,
    });
    await this.audit.record(tx, {
      type: 'agent.created',
      actorId: by,
      objectType: 'agent',
      objectId: p!.id,
      data: { name, builtin: true },
    });
    resetBuiltinAssistantCache();
    return p!.id;
  }

  async update(admin: AuthUser, input: UpdateAssistantSettingsInput): Promise<AssistantSettingsDto> {
    if (input.enabled && input.allowedRoles.length === 0)
      throw new BadRequestException('Wybierz co najmniej jedną rolę z dostępem do Agenta AI');
    const row = await this.db.transaction(async (tx) => {
      const before = await this.row(tx);
      const providerChanged = input.provider !== before.provider;
      let apiKeyEnc = before.apiKeyEnc;
      let apiKeyHint = before.apiKeyHint;
      if (input.clearApiKey || (providerChanged && !input.apiKey)) {
        apiKeyEnc = null;
        apiKeyHint = null;
      }
      if (input.apiKey) {
        apiKeyEnc = sealKey(this.cfg.API_KEY_PEPPER, input.apiKey);
        apiKeyHint = keyHint(input.apiKey);
      }
      if (input.enabled && !apiKeyEnc && input.provider !== 'compatible')
        throw new BadRequestException('Podaj klucz API dostawcy, żeby włączyć Agenta AI');
      const set = {
        enabled: input.enabled,
        provider: input.provider,
        model: input.model,
        baseUrl: input.baseUrl || null,
        apiKeyEnc,
        apiKeyHint,
        displayName: input.displayName,
        instructions: input.instructions,
        allowedRoles: input.allowedRoles,
        mentionsEnabled: input.mentionsEnabled,
        answerAgents: input.answerAgents,
        monthlyBudgetCents: usdToCents(input.monthlyBudgetUsd),
        dailyRequestsPerUser: input.dailyRequestsPerUser,
        maxSteps: input.maxSteps,
        maxWritesPerRun: input.maxWritesPerRun,
        priceInputCents: usdToCents(input.priceInputUsd),
        priceOutputCents: usdToCents(input.priceOutputUsd),
        priceCachedCents: usdToCents(input.priceCachedUsd),
        retentionDays: input.retentionDays,
        updatedBy: admin.id,
        updatedAt: new Date(),
      };
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const [k, v] of Object.entries(set)) {
        if (k === 'updatedAt' || k === 'updatedBy' || k === 'apiKeyEnc') continue;
        const from = before[k as keyof AssistantSettingsRow];
        if (JSON.stringify(from) !== JSON.stringify(v)) changes[k] = { from, to: v };
      }
      if (apiKeyEnc !== before.apiKeyEnc) changes.apiKey = { from: before.apiKeyHint, to: apiKeyHint };
      const [after] = await tx
        .update(assistantSettings)
        .set(set)
        .where(eq(assistantSettings.id, ROW_ID))
        .returning();
      await this.ensurePrincipal(tx, input.displayName, admin.id);
      await this.audit.record(tx, {
        type: 'assistant.settings.updated',
        actorId: admin.id,
        objectType: 'assistant_settings',
        objectId: '1',
        data: { changes },
      });
      return after!;
    });
    this.invalidate();
    return this.dto(row);
  }

  async recordTest(admin: AuthUser, ok: boolean, error: string | null, data: Record<string, unknown>) {
    await this.db.transaction(async (tx) => {
      await this.row(tx);
      await tx
        .update(assistantSettings)
        .set({ lastTestAt: new Date(), lastTestOk: ok, lastError: error })
        .where(eq(assistantSettings.id, ROW_ID));
      await this.audit.record(tx, {
        type: 'assistant.settings.tested',
        actorId: admin.id,
        objectType: 'assistant_settings',
        objectId: '1',
        data: { ok, error, ...data },
      });
    });
    this.invalidate();
  }

  /** Aktywność Agenta AI: włączony i skonfigurowana tożsamość. */
  async active(): Promise<{ row: AssistantSettingsRow; principalId: string } | null> {
    const row = await this.cached();
    if (!row.enabled) return null;
    const principalId = await this.principalId();
    if (!principalId) return null;
    const [a] = await this.db
      .select({ status: agents.status })
      .from(agents)
      .where(and(eq(agents.id, principalId), eq(agents.builtin, true)));
    return a ? { row, principalId } : null;
  }
}
