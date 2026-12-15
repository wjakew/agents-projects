import { createHash } from 'node:crypto';
import { MOBILE_PREFIXES } from '@ap/shared';
import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { bearer } from '../auth/guards';
import type { AppConfig } from '../config';
import type { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from '../redis/throttler-storage';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const req = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request>();
/** Klucz API agenta; token sesji aplikacji mobilnej (ap_mat_) liczy się jak przeglądarka: per IP. */
const hasKey = (ctx: ExecutionContext) => {
  const b = bearer(req(ctx));
  return !!b && !b.startsWith(MOBILE_PREFIXES.access);
};
/** Licznik per klucz (skrót tokenu, nie sam token), także dla nieprawidłowych kluczy. */
export const keyTracker = (r: Record<string, unknown>) =>
  `key:${createHash('sha256')
    .update(bearer(r as unknown as Request) ?? '')
    .digest('hex')
    .slice(0, 32)}`;

/** Jeden licznik na klucz dla całego API (domyślnie Throttler liczy osobno dla każdego endpointu). */
export const perKey = (_: unknown, tracker: string, name: string) => `${name}:${tracker}`;
/** MCP to zawsze POST: zapisy liczymy w narzędziach zmieniających dane, nie per żądanie. */
const isMcp = (c: ExecutionContext) => req(c).path.endsWith('/mcp');

/**
 * default: 600/min na IP i endpoint dla żądań bez klucza (logowanie ma własny, ostrzejszy limit).
 * agentIp: łącznie dla żądań z kluczem API z jednego IP (domyślnie 3000/min = 25 agentów × 120).
 * agent / agentWrite: limity per klucz API (domyślnie 120 żądań i 30 zapisów na minutę).
 */
export function throttlerOptions(cfg: AppConfig, redis: RedisService): ThrottlerModuleOptions {
  return {
    storage: new RedisThrottlerStorage(redis),
    errorMessage: 'Za dużo żądań. Spróbuj ponownie za chwilę.',
    throttlers: [
      // Ludzie i żądania bez klucza: per IP i endpoint.
      { name: 'default', ttl: 60_000, limit: 600, skipIf: hasKey },
      // Agenci: wielu agentów działa z jednego hosta (np. Hermes), więc wspólny limit per IP dla
      // żądań z kluczem jest sumą limitów kluczy. Chroni też przed zalewem losowymi kluczami.
      {
        name: 'agentIp',
        ttl: 60_000,
        limit: cfg.AGENT_IP_RATE_LIMIT,
        skipIf: (c) => !hasKey(c),
        generateKey: perKey,
      },
      {
        name: 'agent',
        ttl: 60_000,
        limit: cfg.AGENT_RATE_LIMIT,
        skipIf: (c) => !hasKey(c),
        getTracker: keyTracker,
        generateKey: perKey,
      },
      {
        name: 'agentWrite',
        ttl: 60_000,
        limit: cfg.AGENT_WRITE_RATE_LIMIT,
        skipIf: (c) => !hasKey(c) || !UNSAFE.has(req(c).method) || isMcp(c),
        getTracker: keyTracker,
        generateKey: perKey,
      },
    ],
  };
}
