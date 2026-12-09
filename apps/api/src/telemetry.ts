/**
 * Telemetria: ładowana jako pierwszy import w main.ts i worker.ts (instrumentacje muszą
 * podpiąć się przed wczytaniem http, express, pg i ioredis).
 *
 * Wszystko jest opcjonalne i sterowane zmiennymi środowiska, bez usług zewnętrznych:
 * - OTEL_EXPORTER_OTLP_ENDPOINT: ślady OTLP/HTTP (np. Jaeger z docker-compose.observability.yml),
 * - METRICS_PORT: metryki w formacie Prometheus pod http://<host>:<port>/metrics (port wewnętrzny),
 * - SENTRY_DSN: błędy do GlitchTip (zgodny z protokołem Sentry) albo innego serwera Sentry.
 */

import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { AggregationType } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import * as Sentry from '@sentry/node';

export const APP_VERSION = process.env.APP_VERSION ?? '1.0.0';

const env = process.env;
const isWorker = process.argv[1]?.endsWith('worker.js') ?? false;
const service = env.OTEL_SERVICE_NAME ?? (isWorker ? 'agents-project-worker' : 'agents-project-api');
const traces = !!env.OTEL_EXPORTER_OTLP_ENDPOINT;
const metricsPort = env.METRICS_PORT ? Number(env.METRICS_PORT) : null;

/** Ścieżki bez śladów: healthcheck, metryki, strumień SSE (połączenie trwa godzinami). */
const IGNORED = ['/api/v1/health', '/metrics', '/api/v1/stream'];

if (env.NODE_ENV !== 'test' && env.OTEL_SDK_DISABLED !== 'true' && (traces || metricsPort)) {
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: service,
      [ATTR_SERVICE_VERSION]: APP_VERSION,
      'deployment.environment.name': env.NODE_ENV ?? 'development',
    }),
    traceExporter: traces ? new OTLPTraceExporter() : undefined,
    metricReader: metricsPort ? new PrometheusExporter({ port: metricsPort, host: '0.0.0.0' }) : undefined,
    // Granica 0,2 s = próg p95 z DoD i alertu WysokaLatencjaP95; bez niej kwantyl byłby interpolowany między 0,1 a 0,25 s.
    views: [
      {
        instrumentName: 'http.server.request.duration',
        aggregation: {
          type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM,
          options: {
            boundaries: [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.5, 1, 2.5, 5, 10],
          },
        },
      },
    ],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => IGNORED.some((p) => req.url?.startsWith(p)),
        // Nagłówki z sekretami (Authorization, Cookie) nie trafiają do śladów: nie zbieramy nagłówków.
      }),
      new ExpressInstrumentation(),
      new NestInstrumentation(),
      // Treść zapytań SQL bez wartości parametrów (dane osobowe zostają w bazie).
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new IORedisInstrumentation(),
    ],
  });
  sdk.start();
  const stop = () => void sdk.shutdown().catch(() => undefined);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (env.SENTRY_DSN && env.NODE_ENV !== 'test') {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    release: `agents-project@${APP_VERSION}`,
    environment: env.NODE_ENV ?? 'development',
    serverName: service,
    // Tylko błędy: śledzenie wydajności robi OpenTelemetry.
    tracesSampleRate: 0,
    skipOpenTelemetrySetup: true,
    sendDefaultPii: false,
    beforeSend(event) {
      // Nigdy nie wysyłamy ciasteczek, nagłówków uwierzytelnienia ani treści żądań.
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        if (event.request.headers) {
          for (const h of Object.keys(event.request.headers))
            if (/^(authorization|cookie|x-api-key|idempotency-key)$/i.test(h))
              delete event.request.headers[h];
        }
      }
      return event;
    },
  });
}

/** Zgłoszenie nieoczekiwanego błędu (500, nieudane zadanie workera). Bez DSN nic nie robi. */
export function reportError(err: unknown, context?: Record<string, unknown>) {
  if (!env.SENTRY_DSN) return;
  Sentry.captureException(err, context ? { extra: context } : undefined);
}
