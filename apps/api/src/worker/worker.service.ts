import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type Job, Worker } from 'bullmq';
import { type AppConfig, CONFIG } from '../config';
import { MailService } from '../mail/mail.service';
import { jobFailures, observeOutboxLag } from '../metrics';
import { PushService } from '../mobile/push.service';
import {
  type DeliveryJob,
  MAIL_QUEUE,
  MAINTENANCE_QUEUE,
  type MailJob,
  mailRetryDelay,
  PUSH_QUEUE,
  type PushJob,
  pushRetryDelay,
  QueuesService,
  WEBHOOK_QUEUE,
  webhookRetryDelay,
} from '../redis/queues.service';
import { RedisService } from '../redis/redis.service';
import { reportError } from '../telemetry';
import { DeliveryProcessor } from './delivery.processor';
import { DispatcherService } from './dispatcher.service';
import { MaintenanceService } from './maintenance.service';

const HOUR = 3600_000;

/**
 * Worker: dispatcher outboxu, dostarczanie webhooków, powiadomienia push i zadania okresowe.
 * Działa w procesie API, gdy RUN_WORKER=true (dev), albo osobno: node dist/worker.js (produkcja).
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Worker');
  private workers: Worker[] = [];
  private started = false;

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly redis: RedisService,
    private readonly queues: QueuesService,
    private readonly dispatcher: DispatcherService,
    private readonly deliveries: DeliveryProcessor,
    private readonly maintenance: MaintenanceService,
    private readonly push: PushService,
    private readonly mail: MailService,
  ) {}

  async onApplicationBootstrap() {
    if (this.cfg.RUN_WORKER) await this.start();
  }

  async start() {
    if (this.started) return;
    this.started = true;
    const prefix = this.cfg.REDIS_PREFIX;
    const base = this.cfg.WEBHOOK_RETRY_BASE_MS;
    this.workers.push(
      new Worker<DeliveryJob>(WEBHOOK_QUEUE, (job) => this.deliveries.process(job), {
        connection: this.redis.connect('worker-webhooks'),
        prefix,
        concurrency: 10,
        settings: { backoffStrategy: (attemptsMade: number) => webhookRetryDelay(base, attemptsMade) },
      }),
      new Worker<PushJob>(PUSH_QUEUE, (job) => this.push.process(job), {
        connection: this.redis.connect('worker-push'),
        prefix,
        concurrency: 20,
        settings: { backoffStrategy: (attemptsMade: number) => pushRetryDelay(attemptsMade) },
      }),
      new Worker<MailJob>(MAIL_QUEUE, (job) => this.mail.process(job), {
        connection: this.redis.connect('worker-mail'),
        prefix,
        concurrency: 5,
        // Pierwsze zadanie ma już opóźnienie 1 min, kolejne: 5 min, 30 min, 2 h.
        settings: { backoffStrategy: (attemptsMade: number) => mailRetryDelay(attemptsMade + 1) },
      }),
      new Worker(MAINTENANCE_QUEUE, (job) => this.runMaintenance(job), {
        connection: this.redis.connect('worker-maintenance'),
        prefix,
        concurrency: 1,
      }),
    );
    for (const w of this.workers) w.on('error', (e) => this.log.warn(e.message));
    // Harmonogramy są idempotentne: kilka workerów nie zdubluje zadań.
    await this.queues.maintenance.upsertJobScheduler('purge-trash', { every: HOUR }, { name: 'purge-trash' });
    await this.queues.maintenance.upsertJobScheduler('cleanup', { every: HOUR }, { name: 'cleanup' });
    await this.queues.maintenance.upsertJobScheduler(
      'notification-digest',
      { every: 60_000 },
      { name: 'notification-digest' },
    );
    await this.queues.maintenance.upsertJobScheduler(
      'key-reminders',
      { every: HOUR },
      { name: 'key-reminders' },
    );
    await this.dispatcher.start();
    observeOutboxLag(() => this.dispatcher.lag());
    this.log.log('Worker uruchomiony');
  }

  private async runMaintenance(job: Job): Promise<unknown> {
    try {
      return await this.maintenanceJob(job);
    } catch (e) {
      jobFailures.add(1, { task: job.name });
      reportError(e, { job: job.name });
      throw e;
    }
  }

  private async maintenanceJob(job: Job): Promise<unknown> {
    if (job.name === 'purge-trash') return this.maintenance.purgeTrash();
    if (job.name === 'cleanup') return this.maintenance.cleanup();
    if (job.name === 'key-reminders') return this.maintenance.keyExpiryReminders();
    if (job.name === 'notification-digest') return this.maintenance.notificationDigest();
    return null;
  }

  async stop() {
    if (!this.started) return;
    this.started = false;
    await this.dispatcher.stop();
    await Promise.allSettled(this.workers.map((w) => w.close()));
    this.workers = [];
  }

  async onApplicationShutdown() {
    await this.stop();
  }
}
