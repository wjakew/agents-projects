import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { buildOpenApi } from './openapi';
import { buildMobileOpenApi } from './openapi-mobile';

/**
 * Przypięta wersja Scalara z sumą SRI (hash z data.jsdelivr.com): podmieniony plik na CDN
 * nie zostanie wykonany. Aktualizacja świadomie, razem z nowym hashem i sprawdzeniem strony.
 */
const SCALAR_BASE = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.87.1/';
const SCALAR = `${SCALAR_BASE}dist/browser/standalone.js`;
const SCALAR_SRI = 'sha256-HKm81Gz6L0wyhKAefJSpHGo62swLiN++aqWtUMP4oC4=';

/** Bez paska dewelopera, czatu AI, MCP, telemetrii i fontów z serwerów Scalara: sama dokumentacja. */
const SCALAR_CONFIG = JSON.stringify({
  showDeveloperTools: 'never',
  showToolbar: 'never',
  agent: { disabled: true },
  mcp: { disabled: true },
  telemetry: false,
  withDefaultFonts: false,
  hideClientButton: false,
  defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
});

const PAGE = `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agents Project · API</title>
</head>
<body>
<script id="api-reference" data-url="/api/v1/openapi.json" data-configuration='${SCALAR_CONFIG}'></script>
<script src="${SCALAR}" integrity="${SCALAR_SRI}" crossorigin="anonymous"></script>
</body>
</html>`;

@Public()
@Controller()
export class DocsController {
  private readonly doc: ReturnType<typeof buildOpenApi>;
  private readonly mobileDoc = buildMobileOpenApi();

  constructor(@Inject(CONFIG) cfg: AppConfig) {
    this.doc = buildOpenApi({ read: cfg.AGENT_RATE_LIMIT, write: cfg.AGENT_WRITE_RATE_LIMIT });
  }

  @Get('openapi.json')
  openapi() {
    return this.doc;
  }

  /** Kontrakt aplikacji mobilnej (ADR-022): tylko endpointy modułu mobile. */
  @Get('mobile/openapi.json')
  mobileOpenapi() {
    return this.mobileDoc;
  }

  /** Dokumentacja (Scalar). Jedyna strona z zewnętrznym skryptem, więc ma własne, wąskie CSP. */
  @Get('docs')
  @Header('Content-Type', 'text/html; charset=utf-8')
  docs(@Res() res: Response) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        `script-src ${SCALAR_BASE}`,
        "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
        "font-src 'self' data:",
        "img-src 'self' data:",
        "connect-src 'self'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
    res.send(PAGE);
  }
}
