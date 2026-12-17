import type { Db } from '@ap/db';
import { events } from '@ap/db';
import { Controller, Get, Logger, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { gt } from 'drizzle-orm';
import type { Response } from 'express';
import { AgentAuthService } from '../agents/agent-auth.service';
import { bearer } from '../auth/guards';
import { SESSION_COOKIE, SessionService } from '../auth/session.service';
import {
  type Actor,
  AgentAllowed,
  type AuthedRequest,
  CurrentActor,
  RequireDpop,
} from '../common/decorators';
import { InjectDb } from '../db/db.module';
import {
  canSeeEvent,
  type LoadedEvent,
  loadEvents,
  STREAM_OBJECT_TYPES,
  toEventDto,
} from '../events/event-query';
import { MobileAuthService } from '../mobile/mobile-auth.service';
import { EventBusService } from './event-bus.service';

const HEARTBEAT_MS = 20_000;
/** Co tyle sprawdzamy, czy sesja / klucz są nadal ważne (wylogowanie, odwołanie klucza). */
const RECHECK_MS = 60_000;
/** Maksymalnie tyle zdarzeń odtwarzamy po ponownym połączeniu; więcej = klient odświeża wszystko. */
const REPLAY_LIMIT = 500;

/**
 * GET /stream: zdarzenia na żywo (Server-Sent Events) dla UI i agentów. Każde zdarzenie ma id = seq;
 * po zerwaniu połączenia EventSource wysyła Last-Event-ID i dostaje pominięte zdarzenia z dziennika.
 */
@AgentAllowed()
@Controller('stream')
export class StreamController {
  private readonly log = new Logger('SSE');

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly bus: EventBusService,
    private readonly sessions: SessionService,
    private readonly agents: AgentAuthService,
    private readonly mobile: MobileAuthService,
  ) {}

  /** Z aplikacji mobilnej tylko z dowodem DPoP: połączenie trwa dłużej niż 15-minutowy token. */
  @Get()
  @RequireDpop()
  @SkipThrottle({ default: true })
  async stream(@CurrentActor() actor: Actor, @Req() req: AuthedRequest, @Res() res: Response) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let last = 0;
    let closed = false;
    // Uprawnienia i zakres odświeżane co RECHECK_MS: zmiana przez administratora działa bez ponownego połączenia.
    let current: Actor = actor;
    const send = (e: LoadedEvent) => {
      if (closed || e.seq <= last || !canSeeEvent(current, e)) return;
      last = e.seq;
      res.write(`id: ${e.seq}\nevent: change\ndata: ${JSON.stringify(toEventDto(e))}\n\n`);
    };
    // Bufor na zdarzenia, które przyjdą w trakcie odtwarzania z bazy.
    const pending: LoadedEvent[] = [];
    let replaying = true;
    const unsubscribe = await this.bus.subscribe((e) => (replaying ? pending.push(e) : send(e)));

    const close = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      clearInterval(recheck);
      res.end();
    };
    req.on('close', close);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    const recheck = setInterval(
      () =>
        void this.stillValid(req).then((a) => {
          if (a === null) close();
          else if (a !== 'unknown') current = a;
        }),
      RECHECK_MS,
    );

    const fromHeader = Number(req.get('last-event-id') ?? req.query.after);
    if (Number.isInteger(fromHeader) && fromHeader > 0) {
      last = fromHeader;
      const missed = await loadEvents(this.db, [gt(events.seq, fromHeader)], {
        forward: true,
        limit: REPLAY_LIMIT + 1,
        types: STREAM_OBJECT_TYPES,
      });
      if (missed.length > REPLAY_LIMIT) {
        // Za dużo do odtworzenia: klient powinien pobrać dane od nowa.
        res.write(`event: reset\ndata: {}\n\n`);
        last = missed[missed.length - 1]!.seq;
      } else for (const e of missed) send(e);
    }
    replaying = false;
    for (const e of pending.sort((a, b) => a.seq - b.seq)) send(e);
    res.write(`event: ready\ndata: ${JSON.stringify({ cursor: last })}\n\n`);
  }

  /** Aktualny aktor połączenia; null = klucz lub sesja już nieważne, 'unknown' = błąd sprawdzenia. */
  private async stillValid(req: AuthedRequest): Promise<Actor | null | 'unknown'> {
    try {
      // Aplikacja mobilna: liczy się urządzenie (sesja), nie access token, który wygasa po 15 minutach.
      const device = req.user?.mobile?.deviceId;
      if (device) return (await this.mobile.deviceActive(device)) ? req.user! : null;
      const key = bearer(req);
      if (key) {
        const r = await this.agents.validate(key, req.ip);
        return r && !('ipDenied' in r) ? r : null;
      }
      const token: unknown = req.cookies?.[SESSION_COOKIE];
      if (typeof token !== 'string') return null;
      return (await this.sessions.validate(token))?.user ?? null;
    } catch (e) {
      this.log.warn(`Sprawdzenie połączenia: ${(e as Error).message}`);
      return 'unknown';
    }
  }
}
