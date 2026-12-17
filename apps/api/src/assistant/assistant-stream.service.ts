import type { AssistantRunEvent } from '@ap/shared';
import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RedisService } from '../redis/redis.service';

/** Zdarzenie strumienia z numerem kolejnym (id w SSE, Last-Event-ID przy wznowieniu). */
export interface IndexedRunEvent {
  i: number;
  e: AssistantRunEvent;
}
type Listener = (e: IndexedRunEvent) => void;

/** Zdarzenia przebiegu żyją w Redisie godzinę: dłużej nikt nie wznawia strumienia. */
const TTL_S = 3600;
/** Fragmenty tekstu zlewamy, żeby nie zapisywać do Redisa każdego tokenu osobno. */
const FLUSH_MS = 80;

/**
 * Strumień przebiegu Agenta AI między procesami (ADR-029): worker dopisuje zdarzenia do listy w Redisie
 * (odtworzenie po zerwaniu połączenia) i publikuje je na kanale przebiegu; API przekazuje je przez SSE.
 */
@Injectable()
export class AssistantStreamService implements OnApplicationShutdown {
  private readonly log = new Logger('AssistantStream');
  private sub: Redis | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(private readonly redis: RedisService) {}

  private listKey(runId: string) {
    return this.redis.key('assistant', 'run', runId);
  }
  private channel(runId: string) {
    return this.redis.key('assistant', 'run', runId, 'live');
  }

  async publish(runId: string, e: AssistantRunEvent): Promise<void> {
    const key = this.listKey(runId);
    const n = await this.redis.client.rpush(key, JSON.stringify(e));
    await this.redis.client.expire(key, TTL_S);
    await this.redis.client.publish(this.channel(runId), JSON.stringify({ i: n - 1, e }));
  }

  /** Nadawca dla jednego przebiegu: zlewa text.delta, zachowuje kolejność zdarzeń. */
  emitter(runId: string) {
    let text = '';
    let timer: NodeJS.Timeout | null = null;
    let chain: Promise<void> = Promise.resolve();
    const push = (e: AssistantRunEvent) => {
      chain = chain.then(() => this.publish(runId, e)).catch((err: Error) => this.log.warn(err.message));
      return chain;
    };
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!text) return chain;
      const t = text;
      text = '';
      return push({ type: 'text.delta', text: t });
    };
    return {
      text: (delta: string) => {
        text += delta;
        if (!timer) timer = setTimeout(() => void flush(), FLUSH_MS);
      },
      emit: (e: AssistantRunEvent) => {
        void flush();
        return push(e);
      },
      flush,
    };
  }

  /** Zdarzenia od pozycji from (włącznie). */
  async replay(runId: string, from: number): Promise<IndexedRunEvent[]> {
    const raw = await this.redis.client.lrange(this.listKey(runId), from, -1);
    return raw.map((r, k) => ({ i: from + k, e: JSON.parse(r) as AssistantRunEvent }));
  }

  async subscribe(runId: string, fn: Listener): Promise<() => void> {
    const ch = this.channel(runId);
    if (!this.sub) {
      this.sub = this.redis.connect('assistant-sub');
      this.sub.on('message', (channel: string, msg: string) => {
        const set = this.listeners.get(channel);
        if (!set) return;
        let e: IndexedRunEvent;
        try {
          e = JSON.parse(msg) as IndexedRunEvent;
        } catch {
          return;
        }
        for (const l of set) l(e);
      });
    }
    let set = this.listeners.get(ch);
    if (!set) {
      set = new Set();
      this.listeners.set(ch, set);
      await this.sub.subscribe(ch);
    }
    set.add(fn);
    return () => {
      const s = this.listeners.get(ch);
      if (!s) return;
      s.delete(fn);
      if (!s.size) {
        this.listeners.delete(ch);
        void this.sub?.unsubscribe(ch).catch(() => undefined);
      }
    };
  }

  async onApplicationShutdown() {
    this.listeners.clear();
  }
}
