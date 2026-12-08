import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

/** Wspólna konfiguracja aplikacji dla main.ts i testów. */
export function configureApp(app: INestApplication) {
  const x = app as NestExpressApplication;
  // API stoi za Next.js / Caddy w sieci prywatnej; req.ip bierzemy z X-Forwarded-For tylko od nich.
  x.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');
  x.disable('x-powered-by');
  x.use(helmet());
  x.use(cookieParser());
  x.useBodyParser('json', { limit: '1mb' });
  x.setGlobalPrefix('api/v1');
  x.enableShutdownHooks();
  return x;
}
