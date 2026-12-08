import { createHash } from 'node:crypto';
import { type Db, idempotencyKeys } from '@ap/db';
import {
  BadRequestException,
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import type { Response } from 'express';
import { catchError, from, mergeMap, type Observable, of, throwError } from 'rxjs';
import { InjectDb } from '../db/db.module';
import type { AuthedRequest } from './decorators';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TTL_MS = 24 * 3_600_000;
const KEY_RE = /^[\x21-\x7e]{1,255}$/;

/**
 * Idempotency-Key dla żądań zmieniających dane (JSON). Ponowione żądanie z tym samym kluczem i treścią
 * dostaje zapamiętaną odpowiedź z nagłówkiem Idempotent-Replayed: true, zamiast tworzyć duplikat.
 * Klucze są per aktor i ważne 24 h. Upload plików (multipart) nie jest objęty.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@InjectDb() private readonly db: Db) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.get('idempotency-key');
    if (key === undefined || !UNSAFE.has(req.method) || !req.actor || req.is('multipart/form-data'))
      return next.handle();
    if (!KEY_RE.test(key))
      throw new BadRequestException('Nieprawidłowy nagłówek Idempotency-Key (1–255 znaków ASCII bez spacji)');

    const principalId = req.actor.id;
    const requestHash = createHash('sha256')
      .update(JSON.stringify([req.method, req.originalUrl, req.body ?? null]))
      .digest('hex');
    const mine = and(eq(idempotencyKeys.principalId, principalId), eq(idempotencyKeys.key, key));

    await this.db
      .delete(idempotencyKeys)
      .where(and(mine, lt(idempotencyKeys.createdAt, new Date(Date.now() - TTL_MS))));
    const [claimed] = await this.db
      .insert(idempotencyKeys)
      .values({ principalId, key, requestHash })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (!claimed) {
      const [prev] = await this.db.select().from(idempotencyKeys).where(mine);
      if (!prev) throw new ConflictException('Żądanie z tym Idempotency-Key jest jeszcze w toku');
      if (prev.requestHash !== requestHash)
        throw new UnprocessableEntityException('Ten Idempotency-Key był już użyty dla innego żądania');
      if (prev.status === null)
        throw new ConflictException('Żądanie z tym Idempotency-Key jest jeszcze w toku');
      res.setHeader('Idempotent-Replayed', 'true');
      return of(prev.response ?? undefined);
    }

    return next.handle().pipe(
      mergeMap((body) =>
        from(
          this.db
            .update(idempotencyKeys)
            .set({ status: res.statusCode, response: (body ?? null) as never })
            .where(mine)
            .then(() => body),
        ),
      ),
      // Błąd (walidacja, 403, 409…) zwalnia klucz: poprawione żądanie można wysłać z tym samym kluczem.
      catchError((e) =>
        from(this.db.delete(idempotencyKeys).where(mine)).pipe(mergeMap(() => throwError(() => e))),
      ),
    );
  }
}
