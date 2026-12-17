import { assistantConversations, assistantRuns, assistantToolCalls, type Db, principals } from '@ap/db';
import {
  type AssistantAdminRunDetailDto,
  type AssistantAdminRunDto,
  type AssistantAdminUsageDto,
  type AssistantConnectionInput,
  type AssistantModelsDto,
  type AssistantRunStatus,
  type AssistantTestResultDto,
  type PrincipalRef,
} from '@ap/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNotNull, lt, sql } from 'drizzle-orm';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { asRef, iso, pref } from '../work/common';
import { type RunRow, runDto } from './assistant-dto';
import { AssistantSettingsService, microToUsd } from './assistant-settings.service';
import { objectLabel } from './prompt';
import { providerError } from './providers';

/**
 * Administracja → Agent AI (ADR-029): test połączenia, modele dostawcy, zużycie i dziennik zapytań.
 * Z prywatnych rozmów administrator widzi tylko metadane (kto, kiedy, ile, jakie narzędzia); pełną treść
 * tylko przy wzmiankach, które i tak są publiczne pod obiektem.
 */
@Injectable()
export class AssistantAdminService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: AssistantSettingsService,
  ) {}

  async test(admin: AuthUser, input?: AssistantConnectionInput): Promise<AssistantTestResultDto> {
    const row = await this.settings.row();
    const provider = this.settings.provider(row, input);
    const t0 = Date.now();
    let ok = false;
    let message: string;
    try {
      const r = await provider.complete('Odpowiedz jednym słowem: OK', 50);
      ok = true;
      message = `Połączenie działa. Model odpowiedział: ${r.text.trim().slice(0, 60) || '(pusta odpowiedź)'}`;
    } catch (e) {
      message = providerError(e);
    }
    const latencyMs = Date.now() - t0;
    await this.settings.recordTest(admin, ok, ok ? null : message, {
      provider: provider.kind,
      model: provider.model,
      ms: latencyMs,
    });
    return { ok, model: provider.model, latencyMs, tools: ok, message };
  }

  async models(input?: AssistantConnectionInput): Promise<AssistantModelsDto> {
    const row = await this.settings.row();
    try {
      return { models: await this.settings.provider(row, input).models() };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException(providerError(e));
    }
  }

  async usage(days: number): Promise<AssistantAdminUsageDto> {
    const from = new Date(Date.now() - days * 86_400_000);
    const inRange = gte(assistantRuns.createdAt, from);
    const [totals] = await this.db
      .select({
        runs: sql<number>`count(*)::int`,
        chatRuns: sql<number>`count(*) filter (where ${assistantRuns.trigger} = 'chat')::int`,
        mentionRuns: sql<number>`count(*) filter (where ${assistantRuns.trigger} = 'mention')::int`,
        inputTokens: sql<number>`coalesce(sum(${assistantRuns.inputTokens}), 0)::bigint`,
        cachedTokens: sql<number>`coalesce(sum(${assistantRuns.cachedTokens}), 0)::bigint`,
        outputTokens: sql<number>`coalesce(sum(${assistantRuns.outputTokens}), 0)::bigint`,
        cost: sql<number>`coalesce(sum(${assistantRuns.costMicro}), 0)::bigint`,
        writes: sql<number>`coalesce(sum(${assistantRuns.writes}), 0)::int`,
        errors: sql<number>`count(*) filter (where ${assistantRuns.status} = 'failed')::int`,
        p95: sql<number | null>`percentile_cont(0.95) within group (order by ${assistantRuns.latencyMs})`,
      })
      .from(assistantRuns)
      .where(inRange);
    const [calls] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(assistantToolCalls)
      .where(gte(assistantToolCalls.createdAt, from));
    const day = sql<string>`to_char(date_trunc('day', ${assistantRuns.createdAt} at time zone 'Europe/Warsaw'), 'YYYY-MM-DD')`;
    const daily = await this.db
      .select({
        day,
        runs: sql<number>`count(*)::int`,
        cost: sql<number>`coalesce(sum(${assistantRuns.costMicro}), 0)::bigint`,
        tokens: sql<number>`coalesce(sum(${assistantRuns.inputTokens} + ${assistantRuns.cachedTokens} + ${assistantRuns.outputTokens}), 0)::bigint`,
      })
      .from(assistantRuns)
      .where(inRange)
      .groupBy(day)
      .orderBy(day);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const people = await this.db
      .select({
        user: pref(principals),
        runs: sql<number>`count(*)::int`,
        cost: sql<number>`coalesce(sum(${assistantRuns.costMicro}), 0)::bigint`,
        usedToday: sql<number>`count(*) filter (where ${assistantRuns.createdAt} >= ${today} and ${assistantRuns.status} <> 'cancelled')::int`,
      })
      .from(assistantRuns)
      .innerJoin(principals, eq(principals.id, assistantRuns.requestedBy))
      .where(inRange)
      .groupBy(principals.id)
      .orderBy(desc(sql`count(*)`))
      .limit(50);
    const tools = await this.db
      .select({
        tool: assistantToolCalls.tool,
        calls: sql<number>`count(*)::int`,
        errors: sql<number>`count(*) filter (where ${assistantToolCalls.status} = 'error')::int`,
      })
      .from(assistantToolCalls)
      .where(gte(assistantToolCalls.createdAt, from))
      .groupBy(assistantToolCalls.tool)
      .orderBy(desc(sql`count(*)`))
      .limit(50);
    const s = await this.settings.cached();
    const t = totals!;
    // Dni bez przebiegów też na wykresie.
    const byDay = new Map(daily.map((d) => [d.day, d]));
    const series: AssistantAdminUsageDto['daily'] = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(
        new Date(Date.now() - i * 86_400_000),
      );
      const r = byDay.get(d);
      series.push({
        day: d,
        runs: r?.runs ?? 0,
        costUsd: microToUsd(Number(r?.cost ?? 0)),
        tokens: Number(r?.tokens ?? 0),
      });
    }
    return {
      days,
      totals: {
        runs: t.runs,
        chatRuns: t.chatRuns,
        mentionRuns: t.mentionRuns,
        inputTokens: Number(t.inputTokens),
        cachedTokens: Number(t.cachedTokens),
        outputTokens: Number(t.outputTokens),
        costUsd: microToUsd(Number(t.cost)),
        toolCalls: calls?.n ?? 0,
        writes: t.writes,
        errors: t.errors,
        p95Ms: t.p95 === null ? null : Math.round(Number(t.p95)),
      },
      monthCostUsd: microToUsd(await this.settings.monthCostMicro()),
      monthlyBudgetUsd: s.monthlyBudgetCents / 100,
      daily: series,
      users: people.map((p) => ({
        user: asRef(p.user)!,
        runs: p.runs,
        costUsd: microToUsd(Number(p.cost)),
        usedToday: p.usedToday,
      })),
      tools,
    };
  }

  private async adminRuns(where: Parameters<typeof and>, limit: number) {
    return this.db
      .select({ run: assistantRuns, by: pref(principals), title: assistantConversations.title })
      .from(assistantRuns)
      .leftJoin(principals, eq(principals.id, assistantRuns.requestedBy))
      .leftJoin(assistantConversations, eq(assistantConversations.id, assistantRuns.conversationId))
      .where(and(...where))
      .orderBy(desc(assistantRuns.id))
      .limit(limit);
  }

  private adminDto(r: { run: RunRow; by: unknown; title: string | null }): AssistantAdminRunDto {
    const where =
      r.run.trigger === 'mention'
        ? r.run.objectType === 'chat_message'
          ? `Czat #${r.run.objectKey ?? ''}`
          : `${objectLabel(r.run.objectType ?? '')} ${r.run.objectKey ?? ''}`
        : (r.title ?? 'Rozmowa usunięta');
    return {
      ...runDto(r.run),
      requestedBy: asRef(r.by as PrincipalRef | null),
      where,
      objectType: r.run.objectType,
      objectKey: r.run.objectKey,
    };
  }

  async runs(q: {
    before?: string;
    limit: number;
    status?: AssistantRunStatus;
    trigger?: 'chat' | 'mention';
    errors?: boolean;
  }): Promise<AssistantAdminRunDto[]> {
    const rows = await this.adminRuns(
      [
        q.before ? lt(assistantRuns.id, q.before) : undefined,
        q.status ? eq(assistantRuns.status, q.status) : undefined,
        q.trigger ? eq(assistantRuns.trigger, q.trigger) : undefined,
        q.errors ? isNotNull(assistantRuns.error) : undefined,
      ],
      q.limit,
    );
    return rows.map((r) => this.adminDto(r));
  }

  async run(id: string): Promise<AssistantAdminRunDetailDto> {
    const [r] = await this.adminRuns([eq(assistantRuns.id, id)], 1);
    if (!r) throw new NotFoundException('Nie znaleziono przebiegu');
    const calls = await this.db
      .select()
      .from(assistantToolCalls)
      .where(eq(assistantToolCalls.runId, id))
      .orderBy(asc(assistantToolCalls.createdAt));
    const mention = r.run.trigger === 'mention';
    const state = r.run.pending as { reply?: string } | null;
    return {
      ...this.adminDto(r),
      toolCalls: calls.map((c) => ({
        tool: c.tool,
        status: c.status,
        summary: mention ? c.summary : c.status === 'error' ? 'Błąd' : '',
        write: c.write,
        args: mention ? c.args : null,
        durationMs: c.durationMs,
        createdAt: iso(c.createdAt),
      })),
      reply: mention ? (state?.reply ?? null) : null,
    };
  }
}
