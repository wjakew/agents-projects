import { type Db, webhookDeliveries, webhooks } from '@ap/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { type DeliveryJob, WEBHOOK_ATTEMPTS, webhookRetryDelay } from '../redis/queues.service';
import { assertPublicUrl, BlockedUrlError } from '../webhooks/ssrf';
import { decryptSecret, signPayload } from '../webhooks/webhook-crypto';

/** Po tylu dostarczeniach z rzędu, które wyczerpały ponowienia, webhook się wyłącza. */
const DISABLE_AFTER = 20;

@Injectable()
export class DeliveryProcessor {
  private readonly log = new Logger('Webhooks');

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  async process(job: Job<DeliveryJob>): Promise<void> {
    const [row] = await this.db
      .select({ d: webhookDeliveries, w: webhooks })
      .from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .where(eq(webhookDeliveries.id, job.data.deliveryId));
    if (row?.d.status !== 'pending') return;
    const { d, w } = row;
    const final = job.attemptsMade + 1 >= WEBHOOK_ATTEMPTS;
    if (!w.active) {
      await this.finish(d.id, { status: 'failed', error: 'Webhook jest wyłączony' });
      return;
    }

    const body = JSON.stringify(d.payload);
    const started = Date.now();
    let status: number | null = null;
    let error: string | null = null;
    try {
      await assertPublicUrl(w.url, this.cfg.WEBHOOK_ALLOW_PRIVATE);
      const res = await fetch(w.url, {
        method: 'POST',
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.cfg.WEBHOOK_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'AgentsProject-Webhooks/1.0',
          'X-AP-Event': d.eventType,
          'X-AP-Delivery': d.id,
          'X-AP-Signature': signPayload(decryptSecret(this.cfg.API_KEY_PEPPER, w.secretEnc), body),
        },
      });
      status = res.status;
      await res.body?.cancel().catch(() => undefined);
      if (res.status < 200 || res.status >= 300) error = `Odpowiedź HTTP ${res.status}`;
    } catch (e) {
      error =
        e instanceof BlockedUrlError
          ? e.message
          : (e as Error).name === 'TimeoutError'
            ? `Brak odpowiedzi w ${this.cfg.WEBHOOK_TIMEOUT_MS / 1000} s`
            : `Błąd połączenia: ${(e as Error).message}`;
      if (e instanceof BlockedUrlError) {
        await this.attempt(d.id, { status: 'failed', responseStatus: null, error, started });
        await this.exhausted(w.id);
        throw new UnrecoverableError(error);
      }
    }

    if (!error) {
      await this.attempt(d.id, { status: 'succeeded', responseStatus: status, error: null, started });
      await this.db.update(webhooks).set({ consecutiveFailures: 0 }).where(eq(webhooks.id, w.id));
      return;
    }
    if (final) {
      await this.attempt(d.id, { status: 'failed', responseStatus: status, error, started });
      await this.exhausted(w.id);
    } else {
      const next = new Date(
        Date.now() + webhookRetryDelay(this.cfg.WEBHOOK_RETRY_BASE_MS, job.attemptsMade + 1),
      );
      await this.attempt(d.id, { status: 'pending', responseStatus: status, error, started, next });
    }
    // Wyjątek = BullMQ ponowi zadanie zgodnie z backoffem.
    throw new Error(error);
  }

  private async attempt(
    id: string,
    a: {
      status: 'pending' | 'succeeded' | 'failed';
      responseStatus: number | null;
      error: string | null;
      started: number;
      next?: Date;
    },
  ) {
    const now = new Date();
    await this.db
      .update(webhookDeliveries)
      .set({
        status: a.status,
        attempts: sql`${webhookDeliveries.attempts} + 1`,
        responseStatus: a.responseStatus,
        error: a.error?.slice(0, 500) ?? null,
        durationMs: Date.now() - a.started,
        lastAttemptAt: now,
        nextAttemptAt: a.next ?? null,
        deliveredAt: a.status === 'succeeded' ? now : null,
      })
      .where(eq(webhookDeliveries.id, id));
  }

  private async finish(id: string, f: { status: 'failed'; error: string }) {
    await this.db
      .update(webhookDeliveries)
      .set({ status: f.status, error: f.error, nextAttemptAt: null })
      .where(eq(webhookDeliveries.id, id));
  }

  /** Dostarczenie wyczerpało ponowienia: licznik porażek, po progu wyłączenie webhooka. */
  private async exhausted(webhookId: string) {
    const [w] = await this.db
      .update(webhooks)
      .set({ consecutiveFailures: sql`${webhooks.consecutiveFailures} + 1` })
      .where(eq(webhooks.id, webhookId))
      .returning({ failures: webhooks.consecutiveFailures });
    if (w && w.failures >= DISABLE_AFTER) {
      await this.db
        .update(webhooks)
        .set({
          active: false,
          disabledReason: `Wyłączony automatycznie po ${DISABLE_AFTER} nieudanych dostarczeniach z rzędu`,
        })
        .where(eq(webhooks.id, webhookId));
      this.log.warn(`Webhook ${webhookId} wyłączony po ${DISABLE_AFTER} porażkach`);
    }
  }
}
