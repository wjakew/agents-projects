import { ForbiddenException, Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { type AppConfig, CONFIG } from '../config';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Ochrona CSRF uzupełniająca SameSite=Lax: żądanie zmieniające dane, wysłane z przeglądarki
 * z innej domeny, jest odrzucane. Klienci bez nagłówka Origin (agenci, curl) nie niosą ciasteczek ofiary.
 */
@Injectable()
export class OriginMiddleware implements NestMiddleware {
  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}
  use(req: Request, _res: Response, next: NextFunction) {
    const origin = req.get('origin');
    if (UNSAFE.has(req.method) && origin && origin !== new URL(this.cfg.WEB_ORIGIN).origin) {
      throw new ForbiddenException('Żądanie z niedozwolonej domeny');
    }
    next();
  }
}
