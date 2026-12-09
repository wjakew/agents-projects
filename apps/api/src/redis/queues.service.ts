import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { type JobsOptions, Queue } from 'bullmq';
import { type AppConfig, CONFIG } from '../config';
import { RedisService } from './redis.service';

export const WEBHOOK_QUEUE = 'webhooks';
export const MAINTENANCE_QUEUE = 'maintenance';

/** Maksymalna liczba prób dostarczenia webhooka i odstępy między nimi (mnożniki WEBHOOK_RETRY_BASE_MS). */
export const WEBHOOK_ATTEMPTS = 8;
const RETRY_STEPS = [1, 6, 30, 180, 720, 2160, 5400]; // 10 s, 1 min, 5 min, 30 min, 2 h, 6 h, 15 h ≈ 24 h

export function webhookRetryDelay(base: number, attemptsMade: number): number {
  return base * RETRY_STEPS[Math.min(attemptsMade, RETRY_STEPS.length) - 1]!;
}

export interface DeliveryJob {
  deliveryId: string;
}

/** Kolejki BullMQ (producent). Konsumentów uruchamia worker. */
@Injectable()
export class QueuesService implements OnApplicationShutdown {
  readonly webhooks: Queue<DeliveryJob>;
  readonly maintenance: Queue;

  constructor(redis: RedisService, @Inject(CONFIG) cfg: AppConfig) {
    const connection = redis.connect('queues');
    this.webhooks = new Queue(WEBHOOK_QUEUE, { connection, prefix: cfg.REDIS_PREFIX });
    this.maintenance = new Queue(MAINTENANCE_QUEUE, { connection, prefix: cfg.REDIS_PREFIX });
  }

  /**
   * Zadanie dostarczenia. jobId wynika z dostarczenia i serii prób, więc ponowne dodanie
   * (po restarcie dispatchera, przez sweeper) nie tworzy duplikatu.
   */
  async enqueueDelivery(deliveryId: string, round: number) {
    const opts: JobsOptions = {
      jobId: `${deliveryId}-${round}`,
      attempts: WEBHOOK_ATTEMPTS,
      backoff: { type: 'custom' },
      removeOnComplete: { age: 24 * 3600 },
      removeOnFail: { age: 7 * 24 * 3600 },
    };
    await this.webhooks.add('deliver', { deliveryId }, opts);
  }

  async onApplicationShutdown() {
    await Promise.allSettled([this.webhooks.close(), this.maintenance.close()]);
  }
}
