import { apiErrors, apiUsage, type Db } from '@ap/db';
import { Injectable, Logger, type NestMiddleware } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { NextFunction, Response } from 'express';
import type { AgentActor, AuthedRequest } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { agentRequests } from '../metrics';

export interface UsageCall {
  method: string;
  path: string;
  status: number;
  detail?: string;
}

/** Licznik wywołań agenta (per klucz i godzina) i dziennik ostatnich błędów. */
@Injectable()
export class UsageService {
  private readonly log = new Logger('Usage');

  constructor(@InjectDb() private readonly db: Db) {}

  async record(actor: AgentActor, call: UsageCall): Promise<void> {
    const error = call.status >= 400;
    if (actor.keyId) {
      await this.db
        .insert(apiUsage)
        .values({
          keyId: actor.keyId,
          agentId: actor.id,
          hour: sql`date_trunc('hour', now())`,
          calls: 1,
          errors: error ? 1 : 0,
        })
        .onConflictDoUpdate({
          target: [apiUsage.keyId, apiUsage.hour],
          set: { calls: sql`${apiUsage.calls} + 1`, errors: sql`${apiUsage.errors} + ${error ? 1 : 0}` },
        });
    }
    if (error) await this.recordError(actor, call);
  }

  /** Błąd bez liczenia wywołania (np. nieudane narzędzie MCP w żądaniu, które już policzono). */
  async recordError(actor: AgentActor, call: UsageCall): Promise<void> {
    await this.db.insert(apiErrors).values({
      agentId: actor.id,
      keyId: actor.keyId || null,
      method: call.method,
      path: call.path.slice(0, 300),
      status: call.status,
      detail: (call.detail ?? '').slice(0, 500),
    });
  }

  /** Zapis w tle: statystyki nie mogą spowolnić ani zepsuć odpowiedzi. */
  fireAndForget(p: Promise<void>) {
    p.catch((e: Error) => this.log.warn(`Nie zapisano statystyk: ${e.message}`));
  }
}

/** Po wysłaniu odpowiedzi zapisuje wywołanie, jeśli wykonał je agent (także odmowy 403 i 429). */
@Injectable()
export class UsageMiddleware implements NestMiddleware {
  constructor(private readonly usage: UsageService) {}

  use(req: AuthedRequest, res: Response, next: NextFunction) {
    res.on('finish', () => {
      const actor = req.actor;
      if (actor?.kind !== 'agent') return;
      const s = res.statusCode;
      agentRequests.add(1, { result: s >= 500 ? 'server_error' : s >= 400 ? 'client_error' : 'ok' });
      this.usage.fireAndForget(
        this.usage.record(actor, {
          method: req.method,
          path: req.originalUrl.split('?')[0]!,
          status: res.statusCode,
          detail: typeof res.locals.problemDetail === 'string' ? res.locals.problemDetail : undefined,
        }),
      );
    });
    next();
  }
}
