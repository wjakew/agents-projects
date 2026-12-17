import {
  assistantConversations,
  assistantMessages,
  assistantRuns,
  assistantToolCalls,
  type Db,
  principals,
  users,
} from '@ap/db';
import { type AssistantBlock, type AssistantRunStatus, assistantToolLabel, type Role } from '@ap/shared';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, asc, eq, gte, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Pool, PoolClient } from 'pg';
import { AgentAuthService } from '../agents/agent-auth.service';
import { ChatService } from '../chat/chat.service';
import { CommentsService, type CommentTarget } from '../collab/comments.service';
import type { Actor, AuthUser } from '../common/decorators';
import { requestContext } from '../common/request-context';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb, POOL } from '../db/db.module';
import { McpDepsService } from '../mcp/mcp-deps.service';
import { blocksText, messageDto, type RunRow, runDto } from './assistant-dto';
import { ASSISTANT_CHANNEL } from './assistant-queue';
import { type AssistantSettingsRow, AssistantSettingsService, costMicro } from './assistant-settings.service';
import { AssistantStreamService } from './assistant-stream.service';
import { AssistantToolbox, objectRef, summarize } from './assistant-tools';
import { objectLabel, systemPrompt } from './prompt';
import { type LlmProvider, providerError, type ToolCall, type ToolResult } from './providers';

/** Tyle przebiegów naraz na jeden proces workera. */
const CONCURRENCY = 4;
const POLL_MS = 5_000;
const SWEEP_MS = 60_000;
/** Przebieg „running” dłużej niż tyle uznajemy za porzucony (restart workera). */
const STALE_MS = 30 * 60_000;
/** Co tyle sprawdzamy w trakcie tury, czy osoba nie przerwała przebiegu. */
const CANCEL_CHECK_MS = 2_000;
/** Więcej zmian w jednym kroku wymaga potwierdzenia (rozmowa) albo jest odrzucane (wzmianka). */
const BULK_WRITES = 5;
const REPLY_MAX = 9_500;
const COMMENT_TARGETS: CommentTarget[] = ['task', 'note', 'diagram', 'project'];

interface Confirm {
  callId: string;
  tool: string;
  title: string;
  detail: string;
  status: 'pending' | 'approved' | 'rejected';
  /** Wywołania, których dotyczy potwierdzenie (zbiorcze: wiele). */
  covers: string[];
}

/** Stan przebiegu czekającego na potwierdzenie (assistant_runs.pending). */
interface PendingState {
  kind: 'confirm';
  history: unknown[];
  calls: ToolCall[];
  confirms: Confirm[];
  blocks: AssistantBlock[];
  lastText: string;
}

class Cancelled extends Error {}

interface Ctx {
  run: RunRow;
  s: AssistantSettingsRow;
  actor: Actor;
  provider: LlmProvider;
  toolbox: AssistantToolbox;
  em: ReturnType<AssistantStreamService['emitter']>;
  history: unknown[];
  blocks: AssistantBlock[];
  lastText: string;
  steps: number;
  writes: number;
  usage: { input: number; cached: number; output: number; cost: number };
  workMs: number;
}

/**
 * Wykonawca przebiegów Agenta AI (ADR-029), w procesie workera. Przebiegi czekają w assistant_runs
 * (status queued, wstawiane w transakcji wiadomości albo wzmianki); wykonawca odbiera je po NOTIFY
 * i okresowo, z FOR UPDATE SKIP LOCKED, więc kilka workerów nie weźmie tego samego.
 */
@Injectable()
export class AssistantRunnerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('AgentAI');
  private listener: PoolClient | null = null;
  private timers: NodeJS.Timeout[] = [];
  private readonly active = new Set<Promise<void>>();
  private stopped = true;
  private filling = false;

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(POOL) private readonly pool: Pool,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly settings: AssistantSettingsService,
    private readonly stream: AssistantStreamService,
    private readonly mcpDeps: McpDepsService,
    private readonly comments: CommentsService,
    private readonly chat: ChatService,
    private readonly agentAuth: AgentAuthService,
  ) {}

  async onApplicationBootstrap() {
    if (this.cfg.RUN_WORKER) await this.start();
  }

  async onApplicationShutdown() {
    await this.stop();
  }

  async start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.listener = await this.pool.connect();
    this.listener.on('notification', () => this.kick());
    this.listener.on('error', (e: Error) => this.log.warn(`LISTEN: ${e.message}`));
    await this.listener.query(`LISTEN ${ASSISTANT_CHANNEL}`);
    this.timers.push(setInterval(() => this.kick(), POLL_MS));
    this.timers.push(
      setInterval(() => void this.sweep().catch((e: Error) => this.log.warn(e.message)), SWEEP_MS),
    );
    void this.sweep().catch((e: Error) => this.log.warn(e.message));
    this.kick();
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    await Promise.allSettled([...this.active]);
    if (this.listener) {
      await this.listener.query(`UNLISTEN ${ASSISTANT_CHANNEL}`).catch(() => undefined);
      // Połączenie wraca do puli: bez naszych słuchaczy (inaczej narastają przy kolejnych startach).
      this.listener.removeAllListeners('notification');
      this.listener.removeAllListeners('error');
      this.listener.release();
      this.listener = null;
    }
  }

  /** Bierze przebiegi z kolejki, dopóki są wolne miejsca. */
  kick() {
    if (this.stopped || this.filling) return;
    this.filling = true;
    void (async () => {
      try {
        while (!this.stopped && this.active.size < CONCURRENCY) {
          const run = await this.claim();
          if (!run) break;
          const p = this.execute(run).finally(() => {
            this.active.delete(p);
            this.kick();
          });
          this.active.add(p);
        }
      } catch (e) {
        this.log.warn(`Kolejka: ${(e as Error).message}`);
      } finally {
        this.filling = false;
      }
    })();
  }

  /** Czeka, aż wszystkie przebiegi w toku się skończą (testy). */
  async idle() {
    while (this.active.size) await Promise.allSettled([...this.active]);
  }

  private async claim(): Promise<RunRow | null> {
    const r = await this.db.execute<{ id: string }>(sql`
      update ${assistantRuns} set status = 'running', started_at = coalesce(started_at, now())
      where id = (
        select id from ${assistantRuns} where status = 'queued'
        order by created_at for update skip locked limit 1
      )
      returning id`);
    const id = r.rows[0]?.id;
    if (!id) return null;
    const [row] = await this.db.select().from(assistantRuns).where(eq(assistantRuns.id, id));
    return row ?? null;
  }

  /** Porzucone przebiegi (worker padł w trakcie) kończymy błędem, żeby rozmowa nie wisiała. */
  async sweep(now = new Date()) {
    const stale = await this.db
      .update(assistantRuns)
      .set({
        status: 'failed',
        error: 'Przerwano: worker został zatrzymany w trakcie pracy',
        finishedAt: now,
      })
      .where(
        and(
          eq(assistantRuns.status, 'running'),
          lt(assistantRuns.startedAt, new Date(now.getTime() - STALE_MS)),
        ),
      )
      .returning();
    for (const r of stale)
      await this.stream.publish(r.id, { type: 'run.finished', run: runDto(r), message: null });
  }

  // ---------- Przebieg ----------

  private async execute(run: RunRow) {
    const t0 = Date.now();
    const em = this.stream.emitter(run.id);
    let ctx: Ctx | null = null;
    try {
      const active = await this.settings.active();
      if (!active) return await this.end(run, em, 'cancelled', 'Agent AI jest wyłączony', null);
      const s = active.row;
      const actor = run.requestedBy ? await this.loadActor(run.requestedBy) : null;
      if (!actor) return await this.end(run, em, 'cancelled', 'Osoba nie ma już dostępu do aplikacji', null);
      if (run.trigger === 'mention') {
        // Wyłączone wzmianki albo wzmianka od innego agenta: bez odpowiedzi, żeby agenci się nie zapętlili.
        if (!s.mentionsEnabled) return await this.end(run, em, 'cancelled', 'Wzmianki są wyłączone', null);
        if (actor.kind === 'agent' && !s.answerAgents)
          return await this.end(run, em, 'cancelled', 'Agent AI nie odpowiada innym agentom', null);
      }
      const denied = await this.denied(run, s, actor);
      if (denied) {
        if (run.trigger === 'mention')
          await requestContext
            .run({ assistant: this.delegation(run, actor, active.principalId) }, () =>
              this.postReply(run, actor, denied),
            )
            .catch(() => {});
        return await this.end(run, em, 'failed', denied, null);
      }
      const provider = this.settings.provider(s);
      await this.db
        .update(assistantRuns)
        .set({ provider: s.provider, model: s.model })
        .where(eq(assistantRuns.id, run.id));
      await em.emit({ type: 'run.started', runId: run.id });
      await requestContext.run(
        {
          assistant: {
            assistantId: active.principalId,
            userId: actor.id,
            runId: run.id,
            trigger: run.trigger as 'chat' | 'mention',
          },
        },
        async () => {
          const toolbox = await AssistantToolbox.open(
            actor,
            this.mcpDeps.deps(async () => false),
            {
              allowDelete: run.trigger === 'chat',
            },
          );
          try {
            ctx = {
              run,
              s,
              actor,
              provider,
              toolbox,
              em,
              history: [],
              blocks: [],
              lastText: '',
              steps: run.steps,
              writes: run.writes,
              usage: {
                input: run.inputTokens,
                cached: run.cachedTokens,
                output: run.outputTokens,
                cost: run.costMicro,
              },
              workMs: run.latencyMs ?? 0,
            };
            await this.loop(ctx, t0);
          } finally {
            await toolbox.close();
          }
        },
      );
    } catch (e) {
      const cancelled = e instanceof Cancelled;
      const msg = cancelled ? 'Przerwano' : providerError(e);
      if (!cancelled) this.log.warn(`Przebieg ${run.id}: ${msg}`);
      const c = ctx as Ctx | null;
      if (c) {
        c.workMs += Date.now() - t0;
        if (!cancelled) c.blocks.push({ type: 'error', message: msg });
        else c.blocks.push({ type: 'text', text: '_Przerwano._' });
      }
      await this.end(run, em, cancelled ? 'cancelled' : 'failed', cancelled ? null : msg, c).catch(
        (err: Error) => this.log.error(`Zakończenie przebiegu ${run.id}: ${err.message}`),
      );
      if (!cancelled && c && run.trigger === 'mention')
        await requestContext
          .run({ assistant: this.delegation(run, c.actor, await this.settings.principalId()) }, () =>
            this.postReply(run, c.actor, `nie udało mi się wykonać prośby: ${msg}`),
          )
          .catch(() => {});
    }
  }

  private delegation(run: RunRow, actor: Actor, assistantId: string | null) {
    return {
      assistantId: assistantId ?? actor.id,
      userId: actor.id,
      runId: run.id,
      trigger: run.trigger as 'chat' | 'mention',
    };
  }

  private async loop(c: Ctx, t0: number) {
    const { run } = c;
    const system = await this.system(c);
    const pending = run.pending as PendingState | null;
    if (pending?.kind === 'confirm') {
      c.history = pending.history;
      c.blocks = pending.blocks;
      c.lastText = pending.lastText;
      const results = await this.executeCalls(c, pending.calls, pending.confirms);
      c.history.push(...c.provider.toolResults(results));
      await this.db.update(assistantRuns).set({ pending: null }).where(eq(assistantRuns.id, run.id));
    } else c.history = await this.initialHistory(c);

    for (;;) {
      if (c.steps >= c.s.maxSteps) {
        this.text(
          c,
          `_Osiągnięto limit ${c.s.maxSteps} kroków na jedno polecenie. Napisz „dalej”, żebym kontynuował._`,
        );
        break;
      }
      await this.assertNotCancelled(run.id);
      await this.assertBudget(c.s);
      const abort = new AbortController();
      const watch = setInterval(
        () =>
          void this.status(run.id).then((st) => {
            if (st === 'cancelled') abort.abort();
          }),
        CANCEL_CHECK_MS,
      );
      let turn: Awaited<ReturnType<LlmProvider['turn']>>;
      try {
        turn = await c.provider.turn({
          system,
          tools: c.toolbox.tools,
          history: c.history,
          onText: (d) => c.em.text(d),
          signal: abort.signal,
        });
      } catch (e) {
        if (abort.signal.aborted) throw new Cancelled();
        throw e;
      } finally {
        clearInterval(watch);
      }
      await c.em.flush();
      c.steps++;
      c.usage.input += turn.usage.input;
      c.usage.cached += turn.usage.cached;
      c.usage.output += turn.usage.output;
      c.usage.cost += costMicro(c.s, turn.usage);
      await this.saveCounters(c);
      c.history.push(turn.message);
      if (turn.text.trim()) {
        this.text(c, turn.text.trim());
        c.lastText = turn.text.trim();
      }
      if (turn.stop === 'refusal') {
        this.text(c, '_Model odmówił wykonania tej prośby._');
        break;
      }
      if (!turn.toolCalls.length) {
        if (turn.stop === 'max_tokens')
          this.text(c, '_Odpowiedź przekroczyła limit długości i została ucięta._');
        break;
      }
      if (turn.stop === 'max_tokens') {
        // Wywołania z uciętej odpowiedzi mogą mieć niepełne argumenty: nie wykonujemy ich.
        c.history.push(
          ...c.provider.toolResults(
            turn.toolCalls.map((t) => ({
              id: t.id,
              content: 'Odpowiedź ucięta przed końcem argumentów: wywołaj narzędzie ponownie, krócej.',
              isError: true,
            })),
          ),
        );
        continue;
      }
      const confirms = this.planConfirms(c, turn.toolCalls);
      if (confirms.length && run.trigger === 'chat') {
        await this.pause(c, turn.toolCalls, confirms, t0);
        return;
      }
      const results = await this.executeCalls(c, turn.toolCalls, confirms);
      c.history.push(...c.provider.toolResults(results));
    }
    c.workMs += Date.now() - t0;
    if (run.trigger === 'mention') {
      const reply = c.lastText || 'Gotowe.';
      await this.postReply(run, c.actor, reply);
      await this.end(run, c.em, 'succeeded', null, c, { reply });
    } else await this.end(run, c.em, 'succeeded', null, c);
  }

  // ---------- Narzędzia i potwierdzenia ----------

  private planConfirms(c: Ctx, calls: ToolCall[]): Confirm[] {
    const out: Confirm[] = [];
    const covered = new Set<string>();
    for (const call of calls) {
      const tool = c.toolbox.find(call.name);
      if (!tool) continue;
      const key = typeof call.args.key === 'string' ? call.args.key : null;
      if (tool.destructive) {
        out.push({
          callId: call.id,
          tool: call.name,
          title: `Przenieść ${key ?? 'obiekt'} do kosza?`,
          detail: `${assistantToolLabel(call.name)}${key ? `: ${key}` : ''}. Obiekt można przywrócić z kosza.`,
          status: 'pending',
          covers: [call.id],
        });
        covered.add(call.id);
      } else if (call.name === 'post_chat_message' && call.args.channel === 'tablica') {
        const title = typeof call.args.title === 'string' ? call.args.title : '';
        const body = typeof call.args.body === 'string' ? call.args.body : '';
        out.push({
          callId: call.id,
          tool: call.name,
          title: 'Opublikować post na Tablicy?',
          detail: `${title ? `${title}\n` : ''}${body.slice(0, 300)}`,
          status: 'pending',
          covers: [call.id],
        });
        covered.add(call.id);
      }
    }
    const writes = calls.filter((call) => c.toolbox.find(call.name)?.write);
    if (writes.length > BULK_WRITES) {
      const rest = writes.filter((w) => !covered.has(w.id));
      if (rest.length)
        out.push({
          callId: `bulk-${rest[0]!.id}`,
          tool: 'bulk',
          title: `Wykonać ${writes.length} zmian naraz?`,
          detail: rest
            .map(
              (w) =>
                `• ${assistantToolLabel(w.name)}${typeof w.args.key === 'string' ? ` ${w.args.key}` : ''}`,
            )
            .join('\n'),
          status: 'pending',
          covers: rest.map((w) => w.id),
        });
    }
    return out;
  }

  private async pause(c: Ctx, calls: ToolCall[], confirms: Confirm[], t0: number) {
    for (const call of calls) {
      const tool = c.toolbox.find(call.name);
      const needs = confirms.some((x) => x.covers.includes(call.id));
      c.blocks.push({
        type: 'tool',
        callId: call.id,
        tool: call.name,
        label: assistantToolLabel(call.name),
        status: needs ? 'needs_confirmation' : 'running',
        write: !!tool?.write,
      });
    }
    // Karty potwierdzeń; wywołania bez potwierdzenia czekają razem z nimi (kolejność ma znaczenie).
    for (const x of confirms)
      c.blocks.push({
        type: 'confirm',
        callId: x.callId,
        tool: x.tool,
        title: x.title,
        detail: x.detail,
        status: 'pending',
      });
    // Bloki kroków z tej tury zostaną zastąpione wynikami po potwierdzeniu.
    const blocks = c.blocks.filter((b) => !(b.type === 'tool' && calls.some((call) => call.id === b.callId)));
    const state: PendingState = {
      kind: 'confirm',
      history: c.history,
      calls,
      confirms,
      blocks,
      lastText: c.lastText,
    };
    c.workMs += Date.now() - t0;
    const [r] = await this.db
      .update(assistantRuns)
      .set({ status: 'awaiting_confirmation', pending: state, latencyMs: c.workMs })
      .where(eq(assistantRuns.id, c.run.id))
      .returning();
    const message = await this.saveMessage(c, c.blocks);
    for (const x of confirms)
      await c.em.emit({
        type: 'confirm.required',
        callId: x.callId,
        tool: x.tool,
        title: x.title,
        detail: x.detail,
      });
    await c.em.emit({ type: 'run.finished', run: runDto(r!), message: message ? messageDto(message) : null });
  }

  private async executeCalls(c: Ctx, calls: ToolCall[], confirms: Confirm[]): Promise<ToolResult[]> {
    const results: ToolResult[] = [];
    for (const call of calls) {
      const tool = c.toolbox.find(call.name);
      const label = assistantToolLabel(call.name);
      const write = !!tool?.write;
      await c.em.emit({ type: 'tool.started', callId: call.id, tool: call.name, label, write });
      const started = Date.now();
      const covering = confirms.filter((x) => x.covers.includes(call.id));
      let status: 'ok' | 'error' | 'rejected' = 'ok';
      let content: string;
      let summary: string;
      let object: ReturnType<typeof objectRef> = null;
      if (!tool) {
        status = 'error';
        content = `Nieznane narzędzie ${call.name}`;
        summary = content;
      } else if (call.invalid) {
        status = 'error';
        content = call.invalid;
        summary = content;
      } else if (covering.length && c.run.trigger === 'mention') {
        status = 'rejected';
        content =
          'Ta operacja wymaga potwierdzenia osoby (usunięcie, post na Tablicy albo ponad 5 zmian naraz), a w odpowiedzi na wzmiankę nie można o nie zapytać. Zaproponuj, żeby osoba zleciła ją w zakładce Agent.';
        summary = 'Wymaga potwierdzenia w zakładce Agent';
      } else if (covering.some((x) => x.status !== 'approved')) {
        status = 'rejected';
        content = 'Osoba nie zgodziła się na tę operację. Nie ponawiaj jej bez nowej prośby.';
        summary = 'Odrzucone';
      } else if (write && c.writes >= c.s.maxWritesPerRun) {
        status = 'error';
        content = `Osiągnięto limit ${c.s.maxWritesPerRun} zmian na jedno polecenie. Podsumuj, co zrobiono, i poproś o kontynuację.`;
        summary = 'Limit zmian';
      } else {
        try {
          const out = await c.toolbox.call(call.name, call.args);
          content = out.text || (out.isError ? 'Błąd' : 'OK');
          status = out.isError ? 'error' : 'ok';
          summary = summarize(call.name, out);
          object = out.isError ? null : objectRef(out.data);
          if (write && !out.isError) c.writes++;
        } catch (e) {
          status = 'error';
          content = `Błąd wywołania narzędzia: ${(e as Error).message}`.slice(0, 500);
          summary = content;
        }
      }
      const durationMs = Date.now() - started;
      await this.db.insert(assistantToolCalls).values({
        runId: c.run.id,
        callId: call.id,
        tool: call.name,
        args: call.args,
        status,
        summary: summary.slice(0, 300),
        write,
        durationMs,
      });
      c.blocks.push({
        type: 'tool',
        callId: call.id,
        tool: call.name,
        label,
        status,
        write,
        summary,
        object,
      });
      await c.em.emit({ type: 'tool.finished', callId: call.id, status, summary, object });
      results.push({ id: call.id, content, isError: status !== 'ok' });
    }
    // Potwierdzenia rozstrzygnięte: karty zostają w rozmowie z decyzją.
    for (const x of confirms)
      if (c.run.trigger === 'chat')
        c.blocks = c.blocks.map((b) =>
          b.type === 'confirm' && b.callId === x.callId
            ? { ...b, status: x.status === 'approved' ? 'approved' : 'rejected' }
            : b,
        );
    await this.saveCounters(c);
    return results;
  }

  // ---------- Historia i kontekst ----------

  private async system(c: Ctx): Promise<string> {
    let context: { type: string; key: string } | null = null;
    if (c.run.conversationId) {
      const [conv] = await this.db
        .select({ t: assistantConversations.contextType, k: assistantConversations.contextKey })
        .from(assistantConversations)
        .where(eq(assistantConversations.id, c.run.conversationId));
      if (conv?.t && conv.k) context = { type: conv.t, key: conv.k };
    }
    const place =
      c.run.objectType === 'chat_message'
        ? `na czacie (#${c.run.objectKey})`
        : `w komentarzu pod: ${objectLabel(c.run.objectType ?? '')} ${c.run.objectKey ?? ''}`;
    const today = new Intl.DateTimeFormat('pl-PL', {
      dateStyle: 'full',
      timeZone: 'Europe/Warsaw',
    }).format(new Date());
    return systemPrompt({
      name: c.s.displayName,
      actor: c.actor,
      instructions: c.s.instructions,
      trigger: c.run.trigger as 'chat' | 'mention',
      readOnly: c.actor.kind === 'user' && c.actor.role === 'viewer',
      context,
      place,
      today,
    });
  }

  private async initialHistory(c: Ctx): Promise<unknown[]> {
    if (c.run.trigger === 'mention') return [c.provider.userMessage(await this.mentionPrompt(c))];
    const convId = c.run.conversationId!;
    const [conv] = await this.db
      .select({ native: assistantConversations.native })
      .from(assistantConversations)
      .where(eq(assistantConversations.id, convId));
    const rows = await this.db
      .select()
      .from(assistantMessages)
      .where(eq(assistantMessages.conversationId, convId))
      .orderBy(asc(assistantMessages.id));
    const mine = rows.filter((m) => m.runId === c.run.id && m.role === 'user');
    const native = conv?.native;
    // Ten sam dostawca i model: historia bez zmian (z blokami myślenia), dopisujemy nowe wiadomości.
    if (native && native.provider === c.s.provider && native.model === c.s.model)
      return [...native.messages, ...mine.map((m) => c.provider.userMessage(blocksText(m.content)))];
    // Inny model: rozmowa odbudowana z tekstu wiadomości.
    const out: unknown[] = [];
    let last: 'user' | 'assistant' | null = null;
    for (const m of rows) {
      const text = blocksText(m.content).trim();
      if (m.role === 'user') {
        if (last === 'user') out.push(c.provider.assistantText('(brak odpowiedzi)'));
        out.push(c.provider.userMessage(text || '(pusta wiadomość)'));
        last = 'user';
      } else if (last === 'user') {
        out.push(c.provider.assistantText(text || '(brak odpowiedzi)'));
        last = 'assistant';
      }
    }
    return out;
  }

  /** Wzmianka: wątek komentarzy albo czatu jako kontekst prośby. */
  private async mentionPrompt(c: Ctx): Promise<string> {
    const r = c.run;
    const who = c.actor.name;
    if (r.objectType === 'chat_message' && r.sourceId) {
      const msg = await this.chat.message(c.actor, r.sourceId);
      const rootId = msg.parentId ?? msg.id;
      const root = msg.parentId ? await this.chat.message(c.actor, rootId) : msg;
      const replies = await this.chat.replies(c.actor, rootId);
      const thread = [root, ...replies].filter((m) => !m.deleted).slice(-20);
      const lines = thread.map(
        (m) => `**${m.author?.name ?? 'ktoś'}** (${m.createdAt.slice(0, 16).replace('T', ' ')}): ${m.body}`,
      );
      return [
        `${who} wspomniał(a) Cię na czacie w kanale #${msg.channel.name}${msg.parentId ? ' (w wątku)' : ''}.`,
        '',
        'Wątek (od najstarszej):',
        ...lines,
        '',
        `Prośba od ${who}:`,
        msg.body,
      ].join('\n');
    }
    const type = r.objectType as CommentTarget;
    if (!COMMENT_TARGETS.includes(type) || !r.objectKey) return `${who} wspomniał(a) Cię. Odpowiedz krótko.`;
    const list = await this.comments.list(c.actor, type, r.objectKey);
    const source = list.find((x) => x.id === r.sourceId) ?? list[list.length - 1];
    const lines = list
      .slice(-20)
      .map(
        (x) => `**${x.author?.name ?? 'ktoś'}** (${x.createdAt.slice(0, 16).replace('T', ' ')}): ${x.body}`,
      );
    return [
      `${who} wspomniał(a) Cię w komentarzu pod: ${objectLabel(type)} ${r.objectKey}. Szczegóły obiektu pobierzesz narzędziami.`,
      '',
      'Komentarze (od najstarszego):',
      ...lines,
      '',
      `Prośba od ${who}:`,
      source?.body ?? '',
    ].join('\n');
  }

  // ---------- Odpowiedź w miejscu wzmianki ----------

  private async postReply(run: RunRow, actor: Actor, text: string) {
    const body = `@${actor.name} ${text}`.slice(0, REPLY_MAX);
    if (run.objectType === 'chat_message' && run.sourceId && run.objectKey) {
      const msg = await this.chat.message(actor, run.sourceId);
      await this.chat.create(actor, run.objectKey, { body, parentId: msg.parentId ?? msg.id }, 'mcp');
      return;
    }
    const type = run.objectType as CommentTarget;
    if (COMMENT_TARGETS.includes(type) && run.objectKey)
      await this.comments.create(actor, type, run.objectKey, body);
  }

  // ---------- Zapis ----------

  private text(c: Ctx, text: string) {
    c.blocks.push({ type: 'text', text });
  }

  private async saveCounters(c: Ctx) {
    await this.db
      .update(assistantRuns)
      .set({
        steps: c.steps,
        writes: c.writes,
        inputTokens: c.usage.input,
        cachedTokens: c.usage.cached,
        outputTokens: c.usage.output,
        costMicro: c.usage.cost,
      })
      .where(eq(assistantRuns.id, c.run.id));
  }

  /** Wiadomość agenta dla przebiegu: jedna na przebieg, nadpisywana do końca pracy. */
  private async saveMessage(c: Ctx, blocks: AssistantBlock[]) {
    if (!c.run.conversationId) return null;
    const [cur] = await this.db
      .select({ id: assistantMessages.id })
      .from(assistantMessages)
      .where(and(eq(assistantMessages.runId, c.run.id), eq(assistantMessages.role, 'assistant')));
    if (cur) {
      const [m] = await this.db
        .update(assistantMessages)
        .set({ content: blocks })
        .where(eq(assistantMessages.id, cur.id))
        .returning();
      return m!;
    }
    const [m] = await this.db
      .insert(assistantMessages)
      .values({ conversationId: c.run.conversationId, runId: c.run.id, role: 'assistant', content: blocks })
      .returning();
    return m!;
  }

  private async end(
    run: RunRow,
    em: ReturnType<AssistantStreamService['emitter']>,
    status: AssistantRunStatus,
    error: string | null,
    c: Ctx | null,
    extra?: { reply: string },
  ) {
    let message = null;
    if (c) {
      await this.saveCounters(c);
      if (run.conversationId) {
        const blocks = c.blocks.length
          ? c.blocks
          : status === 'succeeded'
            ? [{ type: 'text' as const, text: 'Gotowe.' }]
            : [{ type: 'error' as const, message: error ?? 'Przerwano' }];
        message = await this.saveMessage(c, blocks);
        const set: Partial<typeof assistantConversations.$inferInsert> = { updatedAt: new Date() };
        // Historia w formacie dostawcy tylko po udanym przebiegu: po błędzie odbudujemy ją z tekstu.
        if (status === 'succeeded')
          set.native = { provider: c.s.provider, model: c.s.model, messages: c.history };
        else set.native = null;
        await this.db
          .update(assistantConversations)
          .set(set)
          .where(eq(assistantConversations.id, run.conversationId));
      }
    } else if (run.conversationId && error) {
      const [m] = await this.db
        .insert(assistantMessages)
        .values({
          conversationId: run.conversationId,
          runId: run.id,
          role: 'assistant',
          content: [{ type: 'error', message: error }],
        })
        .returning();
      message = m!;
    }
    const [r] = await this.db
      .update(assistantRuns)
      .set({
        status,
        error,
        finishedAt: new Date(),
        latencyMs: c ? c.workMs : null,
        pending: extra ?? null,
      })
      .where(eq(assistantRuns.id, run.id))
      .returning();
    await em.emit({ type: 'run.finished', run: runDto(r!), message: message ? messageDto(message) : null });
  }

  // ---------- Sprawdzenia ----------

  private async loadActor(id: string): Promise<Actor | null> {
    const [u] = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
      })
      .from(users)
      .innerJoin(principals, eq(principals.id, users.id))
      .where(and(eq(users.id, id), eq(users.status, 'active'), isNull(users.deletedAt)));
    if (u) {
      const user: AuthUser = {
        kind: 'user',
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role as Role,
        avatarColor: u.avatarColor,
        sessionId: '',
        setup: null,
      };
      return user;
    }
    return this.agentAuth.loadAgent(id);
  }

  /** Rola, limit dzienny i budżet; komunikat dla osoby albo null. */
  private async denied(run: RunRow, s: AssistantSettingsRow, actor: Actor): Promise<string | null> {
    if (actor.kind === 'user' && !s.allowedRoles.includes(actor.role))
      return 'Twoja rola nie ma dostępu do Agenta AI';
    if (s.monthlyBudgetCents > 0 && (await this.settings.monthCostMicro()) >= s.monthlyBudgetCents * 10_000)
      return 'Wyczerpany miesięczny budżet Agenta AI: skontaktuj się z administratorem';
    if (run.trigger === 'mention' && s.dailyRequestsPerUser > 0) {
      const day = new Date();
      day.setUTCHours(0, 0, 0, 0);
      const [n] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(assistantRuns)
        .where(
          and(
            eq(assistantRuns.requestedBy, actor.id),
            gte(assistantRuns.createdAt, day),
            ne(assistantRuns.status, 'cancelled'),
            ne(assistantRuns.id, run.id),
          ),
        );
      if ((n?.n ?? 0) >= s.dailyRequestsPerUser) return 'Wykorzystano dzienny limit zapytań do Agenta AI';
    }
    return null;
  }

  private async assertBudget(s: AssistantSettingsRow) {
    if (s.monthlyBudgetCents > 0 && (await this.settings.monthCostMicro()) >= s.monthlyBudgetCents * 10_000)
      throw new Error('Wyczerpany miesięczny budżet Agenta AI');
  }

  private async status(id: string): Promise<AssistantRunStatus | null> {
    const [r] = await this.db
      .select({ status: assistantRuns.status })
      .from(assistantRuns)
      .where(eq(assistantRuns.id, id));
    return r?.status ?? null;
  }

  private async assertNotCancelled(id: string) {
    if ((await this.status(id)) === 'cancelled') throw new Cancelled();
  }
}
