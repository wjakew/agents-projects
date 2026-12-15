import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { type JobsOptions, Queue } from 'bullmq';
import { type AppConfig, CONFIG } from '../config';
import { RedisService } from './redis.service';

export const WEBHOOK_QUEUE = 'webhooks';
export const MAINTENANCE_QUEUE = 'maintenance';
export const PUSH_QUEUE = 'push';
export const MAIL_QUEUE = 'mail';

/** Ponowienia e-maili z kolejki (pierwsza próba jest od razu, poza kolejką): 1 min, 5 min, 30 min, 2 h. */
export const MAIL_RETRIES = 4;
const MAIL_STEPS = [60, 300, 1800, 7200];
export const mailRetryDelay = (attemptsMade: number) =>
  MAIL_STEPS[Math.min(attemptsMade, MAIL_STEPS.length) - 1]! * 1000;

export interface MailJob {
  deliveryId: string;
}

/** Próby wysłania powiadomienia push i odstępy (s): APNs sam przechowuje powiadomienie dla wyłączonego telefonu. */
export const PUSH_ATTEMPTS = 5;
const PUSH_STEPS = [5, 30, 120, 600];
export const pushRetryDelay = (attemptsMade: number) =>
  PUSH_STEPS[Math.min(attemptsMade, PUSH_STEPS.length) - 1]! * 1000;

export interface PushJob {
  deliveryId: string;
}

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
  readonly push: Queue<PushJob>;
  readonly mail: Queue<MailJob>;

  constructor(redis: RedisService, @Inject(CONFIG) cfg: AppConfig) {
    const connection = redis.connect('queues');
    this.webhooks = new Queue(WEBHOOK_QUEUE, { connection, prefix: cfg.REDIS_PREFIX });
    this.maintenance = new Queue(MAINTENANCE_QUEUE, { connection, prefix: cfg.REDIS_PREFIX });
    this.push = new Queue(PUSH_QUEUE, { connection, prefix: cfg.REDIS_PREFIX });
    this.mail = new Queue(MAIL_QUEUE, { connection, prefix: cfg.REDIS_PREFIX });
  }

  /** Ponowienie e-maila; jobId = id wpisu w dzienniku i seria (ręczne ponowienie zaczyna nową). */
  async enqueueMail(deliveryId: string, round = 0) {
    await this.mail.add(
      'send',
      { deliveryId },
      {
        jobId: round ? `${deliveryId}-${round}` : deliveryId,
        delay: round ? 0 : mailRetryDelay(1),
        attempts: MAIL_RETRIES,
        backoff: { type: 'custom' },
        removeOnComplete: { age: 3600 },
        removeOnFail: { age: 24 * 3600 },
      },
    );
  }

  /** Zadanie wysłania push; jobId = id wysyłki, więc ponowne dodanie przez sweeper nie dubluje. */
  async enqueuePush(deliveryId: string) {
    await this.push.add(
      'send',
      { deliveryId },
      {
        jobId: deliveryId,
        attempts: PUSH_ATTEMPTS,
        backoff: { type: 'custom' },
        removeOnComplete: { age: 3600 },
        removeOnFail: { age: 24 * 3600 },
      },
    );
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
    await Promise.allSettled([
      this.webhooks.close(),
      this.maintenance.close(),
      this.push.close(),
      this.mail.close(),
    ]);
  }
}
