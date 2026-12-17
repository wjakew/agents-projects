import { type Db, dispatchState, events, uuidv7, webhookDeliveries, webhooks } from '@ap/db';
import { type FeedEventType, isChatEventType, type WebhookPayload } from '@ap/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Pool, PoolClient } from 'pg';
import { AgentAuthService } from '../agents/agent-auth.service';
import { EVENTS_CHANNEL } from '../audit/audit.service';
import type { AgentActor } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb, POOL } from '../db/db.module';
import {
  canSeeEvent,
  type LoadedEvent,
  loadEvents,
  STREAM_OBJECT_TYPES,
  toEventDto,
} from '../events/event-query';
import { PushService } from '../mobile/push.service';
import { EventBusService } from '../realtime/event-bus.service';
import { QueuesService } from '../redis/queues.service';

const STATE = 'outbox';
const BATCH = 200;
/** Zapasowe odpytywanie, gdyby powiadomienie NOTIFY zginęło (np. przy zerwanym połączeniu). */
const POLL_MS = 2_000;
const SWEEP_MS = 30_000;

/**
 * Dispatcher outboxu (ADR-010). Czyta dziennik zdarzeń od zapisanej pozycji, rozgłasza zdarzenia
 * do SSE i tworzy dostarczenia webhooków. Pozycja i dostarczenia zapisują się w jednej transakcji
 * z blokadą wiersza stanu, więc kilka workerów nie rozsyła tego samego dwa razy, a restart wznawia
 * pracę od ostatniej zatwierdzonej pozycji. Zadania w kolejce mają deterministyczny jobId, a sweeper
 * ponawia dodanie zadań dla osieroconych dostarczeń: żadne zdarzenie nie ginie.
 */
@Injectable()
export class DispatcherService {
  private readonly log = new Logger('Dispatcher');
  private listener: PoolClient | null = null;
  private timers: NodeJS.Timeout[] = [];
  private running = false;
  private again = false;
  private stopped = true;
  private idle: Promise<void> = Promise.resolve();

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(POOL) private readonly pool: Pool,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly bus: EventBusService,
    private readonly queues: QueuesService,
    private readonly agentsAuth: AgentAuthService,
    private readonly push: PushService,
  ) {}

  async start() {
    this.stopped = false;
    // Nowa instalacja (albo pierwsze uruchomienie po aktualizacji): startujemy od bieżącego końca dziennika,
    // żeby nie wysyłać webhooków dla historii.
    await this.db
      .insert(dispatchState)
      .values({ name: STATE, lastSeq: sql`(select coalesce(max(${events.seq}), 0) from ${events})` })
      .onConflictDoNothing();
    this.listener = await this.pool.connect();
    this.listener.on('notification', () => this.kick());
    this.listener.on('error', (e: Error) => this.log.warn(`LISTEN: ${e.message}`));
    await this.listener.query(`LISTEN ${EVENTS_CHANNEL}`);
    this.timers.push(setInterval(() => this.kick(), POLL_MS));
    this.timers.push(
      setInterval(() => void this.sweep().catch((e: Error) => this.log.warn(e.message)), SWEEP_MS),
    );
    this.kick();
    void this.sweep().catch((e: Error) => this.log.warn(e.message));
  }

  async stop() {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    await this.idle;
    if (this.listener) {
      await this.listener.query(`UNLISTEN ${EVENTS_CHANNEL}`).catch(() => undefined);
      this.listener.release();
      this.listener = null;
    }
  }

  /** Uruchamia przetwarzanie; wywołania w trakcie pracy zlewają się w jedno kolejne przejście. */
  kick() {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    this.idle = (async () => {
      try {
        do {
          this.again = false;
          while (!this.stopped && (await this.processBatch()) === BATCH) {
            /* kolejna paczka */
          }
          // Webhooki z powiadomień agentów: dostarczenia powstają w transakcji powiadomienia (ADR-024).
          while (!this.stopped && (await this.dispatchPendingWebhooks()) === BATCH) {
            /* kolejna paczka */
          }
          // Push na telefony: wysyłki powstają w transakcji powiadomienia, tej samej co zdarzenie.
          while (!this.stopped && (await this.push.dispatchPending()) === 200) {
            /* kolejna paczka */
          }
        } while (this.again && !this.stopped);
      } catch (e) {
        this.log.error(`Przetwarzanie zdarzeń: ${(e as Error).message}`);
      } finally {
        this.running = false;
      }
    })();
  }

  /** Liczba zdarzeń czekających na dispatcher (metryka ap_outbox_lag_events). */
  async lag(): Promise<number> {
    const r = await this.pool.query<{ lag: string }>(
      `select coalesce((select max(seq) from events), 0) - coalesce((select last_seq from dispatch_state where name = $1), 0) as lag`,
      [STATE],
    );
    return Number(r.rows[0]?.lag ?? 0);
  }

  /** Jedna paczka zdarzeń. Zwraca liczbę przejrzanych zdarzeń (wszystkich typów). */
  async processBatch(): Promise<number> {
    const created: { id: string; round: number }[] = [];
    let published: LoadedEvent[] = [];
    const scanned = await this.db.transaction(async (tx) => {
      await tx.insert(dispatchState).values({ name: STATE, lastSeq: 0 }).onConflictDoNothing();
      const [state] = await tx
        .select()
        .from(dispatchState)
        .where(eq(dispatchState.name, STATE))
        .for('update');
      const from = state?.lastSeq ?? 0;
      const seqs = await tx
        .select({ seq: events.seq })
        .from(events)
        .where(gt(events.seq, from))
        .orderBy(asc(events.seq))
        .limit(BATCH);
      if (!seqs.length) return 0;
      const to = seqs[seqs.length - 1]!.seq;
      const feed = await loadEvents(tx, [gt(events.seq, from), lte(events.seq, to)], {
        forward: true,
        limit: BATCH,
        types: STREAM_OBJECT_TYPES,
      });

      if (feed.length) {
        const hooks = await tx.select().from(webhooks).where(eq(webhooks.active, true));
        const actors = new Map<string, AgentActor | null>();
        for (const h of hooks)
          if (!actors.has(h.agentId)) actors.set(h.agentId, await this.agentsAuth.loadAgent(h.agentId));
        const rows: (typeof webhookDeliveries.$inferInsert)[] = [];
        for (const e of feed)
          for (const h of hooks) {
            const agent = actors.get(h.agentId);
            if (!agent || !canSeeEvent(agent, e)) continue;
            // Czat (ADR-028) tylko dla webhooków, które wskazały typ jawnie; pusta lista go nie obejmuje.
            if (
              isChatEventType(e.type)
                ? !h.eventTypes.includes(e.type)
                : h.eventTypes.length && !h.eventTypes.includes(e.type as FeedEventType)
            )
              continue;
            if (h.projectIds.length && (!e.projectId || !h.projectIds.includes(e.projectId))) continue;
            if (!h.includeOwn && e.actor?.id === h.agentId) continue;
            const id = uuidv7();
            const payload: WebhookPayload = {
              id,
              type: e.type,
              createdAt: new Date().toISOString(),
              webhookId: h.id,
              event: toEventDto(e),
              notification: null,
            };
            rows.push({
              id,
              webhookId: h.id,
              eventSeq: e.seq,
              eventType: e.type,
              payload: { ...payload },
              queuedAt: new Date(),
            });
          }
        if (rows.length) {
          const ins = await tx
            .insert(webhookDeliveries)
            .values(rows)
            .onConflictDoNothing()
            .returning({ id: webhookDeliveries.id, round: webhookDeliveries.round });
          created.push(...ins);
        }
      }
      await tx
        .update(dispatchState)
        .set({ lastSeq: to, updatedAt: new Date() })
        .where(eq(dispatchState.name, STATE));
      published = feed;
      return seqs.length;
    });
    // Po commicie: SSE i kolejka. Gdy proces padnie tutaj, sweeper doda zadania dla dostarczeń.
    if (published.length)
      await this.bus.publish(published).catch((e: Error) => this.log.warn(`SSE: ${e.message}`));
    for (const d of created) await this.queues.enqueueDelivery(d.id, d.round);
    return scanned;
  }

  /** Dostarczenia z outboxu (powiadomienia), które nie trafiły jeszcze do kolejki. */
  async dispatchPendingWebhooks(): Promise<number> {
    const list = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: webhookDeliveries.id, round: webhookDeliveries.round })
        .from(webhookDeliveries)
        .where(and(eq(webhookDeliveries.status, 'pending'), isNull(webhookDeliveries.queuedAt)))
        .orderBy(webhookDeliveries.createdAt)
        .limit(BATCH)
        .for('update', { skipLocked: true });
      if (rows.length)
        await tx
          .update(webhookDeliveries)
          .set({ queuedAt: new Date() })
          .where(
            inArray(
              webhookDeliveries.id,
              rows.map((r) => r.id),
            ),
          );
      return rows;
    });
    for (const d of list) await this.queues.enqueueDelivery(d.id, d.round);
    return list.length;
  }

  /** Dostarczenia czekające dłużej niż powinny (brak zadania w kolejce): dodaj zadanie ponownie. */
  async sweep(): Promise<number> {
    const stale = new Date(Date.now() - SWEEP_MS);
    const rows = await this.db
      .select({ id: webhookDeliveries.id, round: webhookDeliveries.round })
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.status, 'pending'),
          lt(webhookDeliveries.createdAt, stale),
          or(isNull(webhookDeliveries.nextAttemptAt), lt(webhookDeliveries.nextAttemptAt, stale)),
        ),
      )
      .limit(500);
    for (const d of rows) await this.queues.enqueueDelivery(d.id, d.round);
    await this.push.sweep();
    return rows.length;
  }

  get retryBase() {
    return this.cfg.WEBHOOK_RETRY_BASE_MS;
  }
}
