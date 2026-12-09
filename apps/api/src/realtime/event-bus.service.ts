import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { LoadedEvent } from '../events/event-query';
import { RedisService } from '../redis/redis.service';

type Listener = (e: LoadedEvent) => void;

/**
 * Rozgłaszanie zdarzeń między procesami (Redis pub/sub): dispatcher publikuje, każda instancja API
 * przekazuje dalej swoim połączeniom SSE. Subskrypcja startuje leniwie przy pierwszym słuchaczu.
 */
@Injectable()
export class EventBusService implements OnApplicationShutdown {
  private readonly log = new Logger('EventBus');
  private readonly listeners = new Set<Listener>();
  private sub: Redis | null = null;
  private readonly channel: string;

  constructor(private readonly redis: RedisService) {
    this.channel = redis.key('events');
  }

  async publish(events: LoadedEvent[]): Promise<void> {
    for (const e of events) await this.redis.client.publish(this.channel, JSON.stringify(e));
  }

  async subscribe(fn: Listener): Promise<() => void> {
    this.listeners.add(fn);
    if (!this.sub) {
      this.sub = this.redis.connect('events-sub');
      this.sub.on('message', (_ch, msg) => {
        let e: LoadedEvent;
        try {
          e = JSON.parse(msg) as LoadedEvent;
        } catch {
          return;
        }
        for (const l of this.listeners) {
          try {
            l(e);
          } catch (err) {
            this.log.warn(`Słuchacz zdarzeń: ${(err as Error).message}`);
          }
        }
      });
      await this.sub.subscribe(this.channel);
    }
    return () => this.listeners.delete(fn);
  }

  get size() {
    return this.listeners.size;
  }

  async onApplicationShutdown() {
    this.listeners.clear();
  }
}
