import { createHash, createPrivateKey, type KeyObject, sign } from 'node:crypto';
import http2 from 'node:http2';
/** Środowisko APNs podane przez urządzenie razem z tokenem. */
export type ApnsEnvironment = 'sandbox' | 'production';

/*
 * KOPIA apps/api/src/mobile/apns.ts z repozytorium Agents Project (ADR-031: przekaźnik jest osobną usługą,
 * poza workspace pnpm). Zmieniaj oba pliki razem; jedyna różnica to lokalny typ ApnsEnvironment.
 *
 * Klient APNs (Apple Push Notification service): HTTP/2 i token dostawcy JWT ES256 z kluczem .p8 (ADR-022).
 * Jeden klucz .p8 obsługuje oba środowiska; o środowisku decyduje token urządzenia (sandbox dla buildów
 * z Xcode, production dla TestFlight i App Store).
 */

export interface ApnsCredentials {
  keyP8: string;
  keyId: string;
  teamId: string;
  bundleId: string;
}

export interface ApnsMessage {
  token: string;
  environment: ApnsEnvironment;
  payload: Record<string, unknown>;
  /** Identyfikator UUID powiadomienia (widoczny w konsoli Apple i w odpowiedzi). */
  apnsId?: string;
  /** Unix (s): do kiedy APNs ma próbować doręczyć wyłączony telefon; 0 = tylko teraz. */
  expiration?: number;
  collapseId?: string;
}

export type ApnsResult =
  | { ok: true; apnsId: string | null }
  | {
      ok: false;
      status: number;
      reason: string;
      /** Warto ponowić później (limit, chwilowa awaria Apple, zerwane połączenie). */
      retryable: boolean;
      /** Token urządzenia jest nieważny: usuń go, kolejne próby nic nie dadzą. */
      dropToken: boolean;
      /** Problem z kluczem, Team ID albo Bundle ID: dotyczy wszystkich wysyłek. */
      credentialError: boolean;
    };

const ORIGINS: Record<ApnsEnvironment, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};
/** Apple przyjmuje token dostawcy do 60 minut i odrzuca zbyt częste odświeżanie (min. 20 minut). */
const TOKEN_TTL_MS = 40 * 60_000;
const TIMEOUT_MS = 10_000;
const DROP_TOKEN = new Set(['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic']);
const CREDENTIAL = new Set([
  'InvalidProviderToken',
  'ExpiredProviderToken',
  'MissingProviderToken',
  'BadCertificateEnvironment',
  'BadTopic',
  'TopicDisallowed',
]);

/** Klucz z pliku .p8 albo błąd z opisem po polsku (sprawdzane przed zapisem w panelu). */
export function parseP8(pem: string): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey({ key: pem, format: 'pem' });
  } catch {
    throw new Error('Nie udało się odczytać klucza .p8. Wklej całą zawartość pliku AuthKey_….p8.');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    throw new Error('Klucz APNs musi być kluczem EC P-256 (plik .p8 z Apple Developer → Keys).');
  return key;
}

/** Token dostawcy: JWT ES256 z kid = Key ID i iss = Team ID. */
export function providerToken(
  c: Pick<ApnsCredentials, 'keyP8' | 'keyId' | 'teamId'>,
  now = Date.now(),
): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${enc({ alg: 'ES256', kid: c.keyId })}.${enc({ iss: c.teamId, iat: Math.floor(now / 1000) })}`;
  const sig = sign('sha256', Buffer.from(input), { key: parseP8(c.keyP8), dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

export class ApnsClient {
  private sessions = new Map<string, http2.ClientHttp2Session>();
  private tokens = new Map<string, { token: string; at: number }>();

  /** `origin` zastępuje adresy Apple (testy z lokalną atrapą HTTP/2). */
  constructor(private readonly origin?: string) {}

  private token(c: ApnsCredentials): string {
    const id = createHash('sha256').update(`${c.keyId}|${c.teamId}|${c.keyP8}`).digest('hex');
    const hit = this.tokens.get(id);
    if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.token;
    const token = providerToken(c);
    this.tokens.set(id, { token, at: Date.now() });
    return token;
  }

  /** Po odrzuceniu tokenu (InvalidProviderToken) następna wysyłka podpisze nowy. */
  forgetTokens() {
    this.tokens.clear();
  }

  private session(origin: string): http2.ClientHttp2Session {
    const s = this.sessions.get(origin);
    if (s && !s.closed && !s.destroyed) return s;
    const created = http2.connect(origin);
    created.on('error', () => this.sessions.delete(origin));
    created.on('close', () => this.sessions.delete(origin));
    created.on('goaway', () => this.sessions.delete(origin));
    // Bez aktywnych żądań połączenie nie trzyma procesu przy życiu (testy, zamykanie workera).
    created.unref();
    this.sessions.set(origin, created);
    return created;
  }

  async send(c: ApnsCredentials, m: ApnsMessage): Promise<ApnsResult> {
    const origin = this.origin ?? ORIGINS[m.environment];
    let auth: string;
    try {
      auth = this.token(c);
    } catch (e) {
      return fail(0, (e as Error).message, { credentialError: true });
    }
    const headers: http2.OutgoingHttpHeaders = {
      ':method': 'POST',
      ':path': `/3/device/${m.token}`,
      authorization: `bearer ${auth}`,
      'apns-topic': c.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(m.expiration ?? 0),
      'content-type': 'application/json',
      ...(m.apnsId ? { 'apns-id': m.apnsId } : {}),
      ...(m.collapseId ? { 'apns-collapse-id': m.collapseId.slice(0, 64) } : {}),
    };
    return new Promise<ApnsResult>((resolve) => {
      let req: http2.ClientHttp2Stream;
      try {
        req = this.session(origin).request(headers);
      } catch (e) {
        resolve(fail(0, `Połączenie z APNs: ${(e as Error).message}`, { retryable: true }));
        return;
      }
      let status = 0;
      let apnsId: string | null = null;
      let body = '';
      req.setTimeout(TIMEOUT_MS, () => {
        req.close(http2.constants.NGHTTP2_CANCEL);
        resolve(fail(0, 'APNs nie odpowiedział w 10 s', { retryable: true }));
      });
      req.on('response', (h) => {
        status = Number(h[':status'] ?? 0);
        apnsId = typeof h['apns-id'] === 'string' ? h['apns-id'] : null;
      });
      req.setEncoding('utf8');
      req.on('data', (d: string) => {
        body += d;
      });
      req.on('error', (e) => resolve(fail(0, `Połączenie z APNs: ${e.message}`, { retryable: true })));
      req.on('end', () => {
        if (status === 200) return resolve({ ok: true, apnsId });
        let reason = `HTTP ${status}`;
        try {
          reason = (JSON.parse(body) as { reason?: string }).reason ?? reason;
        } catch {
          /* bez treści */
        }
        resolve(
          fail(status, reason, {
            retryable: status === 429 || status >= 500,
            dropToken: DROP_TOKEN.has(reason) || status === 410,
            credentialError: CREDENTIAL.has(reason),
          }),
        );
      });
      req.end(JSON.stringify(m.payload));
    });
  }

  close() {
    for (const s of this.sessions.values()) s.close();
    this.sessions.clear();
  }
}

function fail(
  status: number,
  reason: string,
  f: Partial<{ retryable: boolean; dropToken: boolean; credentialError: boolean }>,
): ApnsResult {
  return {
    ok: false,
    status,
    reason,
    retryable: f.retryable ?? false,
    dropToken: f.dropToken ?? false,
    credentialError: f.credentialError ?? false,
  };
}
