import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import IORedis, { type Redis } from 'ioredis';
import { type AppConfig, CONFIG } from '../config';

/**
 * Połączenia z Redisem: kolejki BullMQ, pub/sub dla SSE i liczniki limitów.
 * Wszystkie klucze mają prefiks z REDIS_PREFIX (osobne środowiska i testy na jednym serwerze).
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly log = new Logger('Redis');
  private readonly connections: Redis[] = [];
  readonly client: Redis;
  readonly prefix: string;

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {
    this.prefix = cfg.REDIS_PREFIX;
    this.client = this.connect('main');
  }

  /** Nowe połączenie (subskrypcja pub/sub i workery BullMQ potrzebują własnych). */
  connect(name: string): Redis {
    // maxRetriesPerRequest: null jest wymagane przez BullMQ dla blokujących poleceń.
    const c = new IORedis(this.cfg.REDIS_URL, { maxRetriesPerRequest: null, connectionName: `ap:${name}` });
    c.on('error', (e) => this.log.warn(`${name}: ${e.message}`));
    this.connections.push(c);
    return c;
  }

  key(...parts: string[]): string {
    return [this.prefix, ...parts].join(':');
  }

  async onApplicationShutdown() {
    await Promise.allSettled(this.connections.map((c) => c.quit()));
  }
}
