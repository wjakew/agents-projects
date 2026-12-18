import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),
  /** Bezwzględny czas życia sesji: po nim trzeba zalogować się ponownie, mimo aktywności (ADR-012). */
  SESSION_MAX_DAYS: z.coerce.number().int().positive().default(30),
  /** Nieudane logowania na jedno konto w ciągu 15 minut, po których konto jest chwilowo blokowane. */
  LOGIN_LOCKOUT_ATTEMPTS: z.coerce.number().int().positive().default(10),
  /**
   * Token kreatora pierwszego uruchomienia: gdy ustawiony, utworzenie pierwszego administratora w przeglądarce
   * wymaga jego podania (serwer publiczny, zanim ktokolwiek założy konto).
   */
  SETUP_TOKEN: z.string().min(8, 'SETUP_TOKEN musi mieć co najmniej 8 znaków').optional(),
  COOKIE_SECURE: bool.default(false),
  SMTP_URL: z.string().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('Agents Project <no-reply@agents-project.local>'),
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  STORAGE_DRIVER: z.enum(['fs', 's3']).default('fs'),
  STORAGE_DIR: z.string().default('.data/uploads'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('agents-project'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool.default(true),
  /** Sekret do HMAC kluczy API. Zmiana unieważnia wszystkie klucze. */
  API_KEY_PEPPER: z.string().min(32, 'API_KEY_PEPPER musi mieć co najmniej 32 znaki').optional(),
  /** Limity per klucz API na minutę: wszystkie żądania / żądania zmieniające dane. */
  AGENT_RATE_LIMIT: z.coerce.number().int().positive().default(120),
  AGENT_WRITE_RATE_LIMIT: z.coerce.number().int().positive().default(30),
  /** Wszystkie żądania z kluczami API z jednego adresu IP na minutę (wielu agentów na jednym hoście). */
  AGENT_IP_RATE_LIMIT: z.coerce.number().int().positive().default(3000),
  REDIS_URL: z.string().default('redis://localhost:6380'),
  /** Prefiks kluczy w Redisie (osobne środowiska i testy na jednym serwerze). */
  REDIS_PREFIX: z.string().default('ap'),
  /** Worker (outbox, webhooki, kosz, przypomnienia) w procesie API. Na produkcji osobny kontener. */
  RUN_WORKER: bool.default(true),
  /** Konta pokazowe bez TOTP (ADR-026), tylko na instancji demo. */
  DEMO_ACCOUNTS: bool.default(false),
  /** Webhooki na adresy prywatne i localhost: tylko dev i testy (ochrona przed SSRF). */
  WEBHOOK_ALLOW_PRIVATE: bool.optional(),
  /** Podstawa opóźnień ponowień webhooków (domyślnie 10 s → ~24 h przy ostatniej próbie). */
  WEBHOOK_RETRY_BASE_MS: z.coerce.number().int().positive().default(10_000),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  /**
   * Adres APNs zamiast api.push.apple.com / api.sandbox.push.apple.com: tylko testy i lokalna atrapa
   * (np. http://127.0.0.1:2197). Poza testami zostaw puste.
   */
  APNS_ORIGIN: z.string().url().optional(),
  /**
   * Przekaźnik push pod adresem http:// (sieć wewnętrzna Dockera, np. http://push-api:4100). Domyślnie tylko
   * poza produkcją; na produkcji z przekaźnikiem na tym samym serwerze ustaw true.
   */
  PUSH_RELAY_ALLOW_HTTP: bool.optional(),
  /** Inny root App Attest (PEM) zamiast Apple App Attestation Root CA: tylko testy, na produkcji zabroniony. */
  APP_ATTEST_ROOT_PEM: z.string().optional(),
});

export type AppConfig = z.infer<typeof envSchema> & {
  API_KEY_PEPPER: string;
  WEBHOOK_ALLOW_PRIVATE: boolean;
  PUSH_RELAY_ALLOW_HTTP: boolean;
};
export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const r = envSchema.safeParse(env);
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Nieprawidłowa konfiguracja środowiska:\n${msg}`);
  }
  const cfg = r.data;
  if (!cfg.API_KEY_PEPPER) {
    if (cfg.NODE_ENV === 'production')
      throw new Error('Nieprawidłowa konfiguracja środowiska:\nAPI_KEY_PEPPER: wymagany na produkcji');
    cfg.API_KEY_PEPPER = 'dev-only-pepper-do-not-use-in-production-0000';
  }
  cfg.WEBHOOK_ALLOW_PRIVATE ??= cfg.NODE_ENV !== 'production';
  cfg.PUSH_RELAY_ALLOW_HTTP ??= cfg.NODE_ENV !== 'production';
  if (cfg.APP_ATTEST_ROOT_PEM && cfg.NODE_ENV === 'production')
    throw new Error('Nieprawidłowa konfiguracja środowiska:\nAPP_ATTEST_ROOT_PEM: niedozwolony na produkcji');
  return cfg as AppConfig;
}
