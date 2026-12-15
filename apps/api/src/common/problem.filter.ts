import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { reportError } from '../telemetry';
import { ProposedResponse } from './proposed.interceptor';

const TITLES: Record<number, string> = {
  400: 'Nieprawidłowe żądanie',
  401: 'Wymagane uwierzytelnienie',
  403: 'Brak uprawnień',
  404: 'Nie znaleziono',
  405: 'Metoda niedozwolona',
  409: 'Konflikt',
  413: 'Plik jest za duży (limit 25 MB)',
  422: 'Nie można przetworzyć żądania',
  426: 'Wymagana aktualizacja aplikacji',
  429: 'Zbyt wiele żądań, spróbuj za chwilę',
  500: 'Błąd serwera',
};

/** Każdy błąd jako application/problem+json (RFC 9457). */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('Problem');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    // Zapis agenta w trybie draft: 202 z propozycją, to nie jest błąd.
    if (err instanceof ProposedResponse) {
      res.status(202).json(err.getResponse());
      return;
    }
    let status = 500;
    let body: Record<string, unknown> = {};
    if (err instanceof HttpException) {
      status = err.getStatus();
      const r = err.getResponse();
      if (typeof r === 'string') body = { detail: r };
      else if (r && typeof r === 'object') {
        const o = r as Record<string, unknown>;
        body = {
          ...(typeof o.title === 'string' ? { title: o.title } : {}),
          ...(typeof o.detail === 'string' ? { detail: o.detail } : {}),
          ...(typeof o.message === 'string' && status !== 429 ? { detail: o.message } : {}),
          ...(Array.isArray(o.errors) ? { errors: o.errors } : {}),
          // Pola rozszerzeń RFC 9457, np. currentVersion przy konflikcie wersji diagramu.
          ...(o.extensions && typeof o.extensions === 'object'
            ? (o.extensions as Record<string, unknown>)
            : {}),
        };
      }
    } else {
      this.log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      reportError(err);
    }
    // Dla statystyk agenta (UsageMiddleware): komunikat błędu bez ponownego parsowania odpowiedzi.
    res.locals.problemDetail = typeof body.detail === 'string' ? body.detail : (TITLES[status] ?? 'Błąd');
    res
      .status(status)
      .type('application/problem+json')
      .json({ type: 'about:blank', title: TITLES[status] ?? 'Błąd', status, ...body });
  }
}
