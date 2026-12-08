import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { bearer } from '../auth/guards';
import { loadConfig } from '../config';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const req = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request>();
const hasKey = (ctx: ExecutionContext) => !!bearer(req(ctx));
/** Licznik per klucz (skrót tokenu, nie sam token), także dla nieprawidłowych kluczy. */
const keyTracker = (r: Record<string, unknown>) =>
  `key:${createHash('sha256')
    .update(bearer(r as unknown as Request) ?? '')
    .digest('hex')
    .slice(0, 32)}`;

/** Jeden licznik na klucz dla całego API (domyślnie Throttler liczy osobno dla każdego endpointu). */
const perKey = (_: ExecutionContext, tracker: string, name: string) => `${name}:${tracker}`;

/**
 * default: 600/min na IP dla wszystkich (logowanie ma własny, ostrzejszy limit).
 * agent / agentWrite: limity per klucz API (domyślnie 120 żądań i 30 zapisów na minutę).
 */
export function throttlerOptions(): ThrottlerModuleOptions {
  const cfg = loadConfig();
  return {
    errorMessage: 'Za dużo żądań. Spróbuj ponownie za chwilę.',
    throttlers: [
      { name: 'default', ttl: 60_000, limit: 600 },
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
        skipIf: (c) => !hasKey(c) || !UNSAFE.has(req(c).method),
        getTracker: keyTracker,
        generateKey: perKey,
      },
    ],
  };
}
