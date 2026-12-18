import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Prefiks klucza klienta przekaźnika; taki sam sprawdza panel instancji (@ap/shared PUSH_RELAY_KEY_PREFIX). */
export const KEY_PREFIX = 'ap_rly_';

const clientSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  /** HMAC-SHA256 klucza z PUSH_KEY_PEPPER, hex. */
  keyHash: z.string().regex(/^[0-9a-f]{64}$/, 'keyHash: 64 znaki hex'),
  enabled: z.boolean().default(true),
  /** Wysyłki na minutę; po przekroczeniu 429 (instancja ponowi później). */
  ratePerMinute: z.number().int().positive().default(600),
});
export type RelayClient = z.infer<typeof clientSchema>;

export const hashKey = (pepper: string, key: string) =>
  createHmac('sha256', pepper).update(key).digest('hex');

/** Nowy klucz: 240 bitów losowych (base64url, 40 znaków) z prefiksem. */
export const newKey = () => `${KEY_PREFIX}${randomBytes(30).toString('base64url')}`;

/** Skrót tokenu urządzenia do logów (nigdy cały token). */
export const tokenTag = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 12);

export function parseClients(json: string): RelayClient[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Plik klientów nie jest poprawnym JSON-em');
  }
  const r = z.array(clientSchema).safeParse(raw);
  if (!r.success)
    throw new Error(
      `Plik klientów: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  const ids = new Set<string>();
  for (const c of r.data) {
    if (ids.has(c.id)) throw new Error(`Plik klientów: powtórzone id ${c.id}`);
    ids.add(c.id);
  }
  return r.data;
}

/** Klienci z pliku JSON, przeładowywani na żądanie (SIGHUP), z limitem wysyłek na minutę w pamięci. */
export class ClientRegistry {
  private clients: RelayClient[] = [];
  private windows = new Map<string, { start: number; n: number }>();

  constructor(
    private readonly pepper: string,
    private readonly file?: string,
    initial?: RelayClient[],
  ) {
    if (initial) this.clients = initial;
    else this.reload();
  }

  /** Wczytuje plik od nowa; przy błędzie zostawia poprzednią listę i rzuca wyjątek. */
  reload(): number {
    if (!this.file) return this.clients.length;
    this.clients = parseClients(readFileSync(this.file, 'utf8'));
    return this.clients.length;
  }

  get size() {
    return this.clients.length;
  }

  /** Klient dla klucza z nagłówka (porównanie skrótów w stałym czasie) albo null. */
  authenticate(key: string | undefined): RelayClient | null {
    if (!key?.startsWith(KEY_PREFIX)) return null;
    const h = Buffer.from(hashKey(this.pepper, key), 'hex');
    let found: RelayClient | null = null;
    for (const c of this.clients) {
      if (timingSafeEqual(h, Buffer.from(c.keyHash, 'hex'))) found = c;
    }
    return found?.enabled ? found : null;
  }

  /** true = mieści się w limicie (okno minutowe). */
  allow(c: RelayClient, now = Date.now()): boolean {
    const w = this.windows.get(c.id);
    if (!w || now - w.start >= 60_000) {
      this.windows.set(c.id, { start: now, n: 1 });
      return true;
    }
    if (w.n >= c.ratePerMinute) return false;
    w.n++;
    return true;
  }
}
