import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { parseP8 } from './apns';

const APPLE_ID = /^[A-Z0-9]{10}$/;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PORT: z.coerce.number().int().positive().default(4100),
  HOST: z.string().default('0.0.0.0'),
  APNS_KEY_P8: z.string().optional(),
  /** Plik z kluczem .p8 (sekret Dockera); ma pierwszeństwo przed APNS_KEY_P8. */
  APNS_KEY_P8_FILE: z.string().optional(),
  APNS_KEY_ID: z.string().regex(APPLE_ID, 'Key ID ma 10 znaków (wielkie litery i cyfry)'),
  APNS_TEAM_ID: z.string().regex(APPLE_ID, 'Team ID ma 10 znaków (wielkie litery i cyfry)'),
  APNS_BUNDLE_ID: z
    .string()
    .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, 'Bundle ID ma postać np. pl.firma.agentsproject'),
  PUSH_KEY_PEPPER: z.string().min(32, 'PUSH_KEY_PEPPER musi mieć co najmniej 32 znaki'),
  PUSH_CLIENTS_FILE: z.string().min(1, 'Podaj PUSH_CLIENTS_FILE (plik JSON z klientami)'),
  /** Adres APNs zamiast api.push.apple.com: tylko testy i lokalna atrapa. */
  APNS_ORIGIN: z.string().url().optional(),
});

export interface RelayConfig {
  port: number;
  host: string;
  apns: { keyP8: string; keyId: string; teamId: string; bundleId: string };
  pepper: string;
  clientsFile: string;
  apnsOrigin?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const fail = (msg: string): never => {
    throw new Error(`Nieprawidłowa konfiguracja przekaźnika:\n${msg}`);
  };
  const r = envSchema.safeParse(env);
  if (!r.success) fail(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
  const c = r.data!;
  if (c.APNS_ORIGIN && c.NODE_ENV === 'production') fail('APNS_ORIGIN: niedozwolony na produkcji');
  let keyP8 = c.APNS_KEY_P8;
  if (c.APNS_KEY_P8_FILE) {
    try {
      keyP8 = readFileSync(c.APNS_KEY_P8_FILE, 'utf8');
    } catch {
      fail(`APNS_KEY_P8_FILE: nie można odczytać pliku ${c.APNS_KEY_P8_FILE}`);
    }
  }
  if (!keyP8?.trim()) fail('APNS_KEY_P8 albo APNS_KEY_P8_FILE: brak klucza .p8');
  try {
    parseP8(keyP8!.trim());
  } catch (e) {
    fail(`Klucz APNs: ${(e as Error).message}`);
  }
  return {
    port: c.PORT,
    host: c.HOST,
    apns: { keyP8: keyP8!.trim(), keyId: c.APNS_KEY_ID, teamId: c.APNS_TEAM_ID, bundleId: c.APNS_BUNDLE_ID },
    pepper: c.PUSH_KEY_PEPPER,
    clientsFile: c.PUSH_CLIENTS_FILE,
    apnsOrigin: c.APNS_ORIGIN,
  };
}
