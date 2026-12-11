import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { looksLikeApiKey } from './agents/keys';
import { bearer } from './auth/guards';

/** Wspólna konfiguracja aplikacji dla main.ts i testów. */
export function configureApp(app: INestApplication) {
  const x = app as NestExpressApplication;
  // API stoi za Next.js / Caddy w sieci prywatnej; req.ip bierzemy z X-Forwarded-For tylko od nich.
  x.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');
  x.disable('x-powered-by');
  x.use(helmet());
  x.use(cookieParser());
  // MCP: attach_file przesyła plik w base64 (do 10 MB), więc większy limit tylko na tej ścieżce
  // i tylko z nagłówkiem klucza API w poprawnym formacie; bez niego obowiązuje zwykły limit 1 MB.
  const bigJson = json({ limit: '16mb' });
  x.use('/api/v1/mcp', (req: Request, res: Response, next: NextFunction) => {
    const key = bearer(req);
    if (key && looksLikeApiKey(key)) bigJson(req, res, next);
    else next();
  });
  // Artefakty HTML mają do 2 MB treści (JSON z HTML jako tekstem).
  x.use('/api/v1/artifacts', json({ limit: '3mb' }));
  // Odpowiedzi API zawierają dane osobowe: bez zapisu w cache przeglądarki i pośredników.
  // Pliki (attachments) i SSE ustawiają własne nagłówki, które to nadpisują.
  x.use('/api/v1', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  x.useBodyParser('json', { limit: '1mb' });
  x.setGlobalPrefix('api/v1');
  x.enableShutdownHooks();
  return x;
}
