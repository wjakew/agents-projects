import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { isProposed } from '../work/drafts.service';

/** Odpowiedź 202 z propozycją (agent w trybie draft); filtr błędów wysyła ją jako zwykłe JSON. */
export class ProposedResponse extends HttpException {
  constructor(body: object) {
    super(body, HttpStatus.ACCEPTED);
  }
}

/**
 * Zamienia wynik „propozycja” na 202 Accepted. Zarejestrowany przed IdempotencyInterceptor,
 * więc powtórzone żądanie z tym samym Idempotency-Key też dostaje 202 i nie tworzy drugiej propozycji.
 */
@Injectable()
export class ProposedInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((body) => {
        if (isProposed(body)) throw new ProposedResponse(body);
        return body;
      }),
    );
  }
}
