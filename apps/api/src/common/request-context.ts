import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/** Dane żądania widoczne w całym łańcuchu wywołań (np. dla audytu), bez przekazywania przez parametry. */
export interface RequestContext {
  /** Żądanie z aplikacji mobilnej: kto i z którego urządzenia (uzupełnia AuthGuard). */
  mobile?: { userId: string; deviceId: string; appVersion: string };
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

/** Otwiera pusty kontekst dla każdego żądania; strażnik uzupełnia go po uwierzytelnieniu. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(_req: Request, _res: Response, next: NextFunction) {
    requestContext.run({}, next);
  }
}
