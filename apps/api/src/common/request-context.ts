import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/** Dane żądania widoczne w całym łańcuchu wywołań (np. dla audytu), bez przekazywania przez parametry. */
export interface RequestContext {
  /** Żądanie z aplikacji mobilnej: kto i z którego urządzenia (uzupełnia AuthGuard). */
  mobile?: { userId: string; deviceId: string; appVersion: string };
  /**
   * Agent AI działa w imieniu osoby (ADR-029): serwisy sprawdzają uprawnienia osoby (userId), a zdarzenia,
   * powiadomienia, komentarze i wiadomości czatu mają autora Agent AI (assistantId) z dopiskiem „w imieniu”.
   */
  assistant?: { assistantId: string; userId: string; runId: string; trigger: 'chat' | 'mention' };
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

/** Kto jest autorem zmiany: Agent AI, gdy działa w imieniu tej osoby, inaczej sama osoba. */
export function authorId(actorId: string): string {
  const a = requestContext.getStore()?.assistant;
  return a && a.userId === actorId ? a.assistantId : actorId;
}

/** Otwiera pusty kontekst dla każdego żądania; strażnik uzupełnia go po uwierzytelnieniu. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(_req: Request, _res: Response, next: NextFunction) {
    requestContext.run({}, next);
  }
}
