import type { ApnsClient, ApnsCredentials, ApnsMessage, ApnsResult } from './apns';

/*
 * Droga wysyłki push (ADR-031). Obie zwracają ten sam ApnsResult, więc ponawianie, usuwanie nieważnych tokenów
 * i błędy danych dostępowych działają w PushService tak samo w obu trybach.
 */
export interface PushTransport {
  readonly mode: 'direct' | 'relay';
  send(m: ApnsMessage): Promise<ApnsResult>;
  /** Po błędzie danych dostępowych: następna wysyłka zaczyna od nowa (nowy token dostawcy). */
  forget(): void;
}

/** Bezpośrednio do APNs kluczem .p8 zapisanym w panelu (jak przed ADR-031). */
export class DirectTransport implements PushTransport {
  readonly mode = 'direct' as const;
  constructor(
    private readonly apns: ApnsClient,
    private readonly creds: ApnsCredentials,
  ) {}
  send(m: ApnsMessage) {
    return this.apns.send(this.creds, m);
  }
  forget() {
    this.apns.forgetTokens();
  }
}

export interface RelayConfig {
  url: string;
  key: string;
}

const RELAY_TIMEOUT_MS = 10_000;

/** Przekaźnik push wydawcy (agents-project-push-api): POST /v1/push z kluczem ap_rly_. */
export class RelayTransport implements PushTransport {
  readonly mode = 'relay' as const;
  constructor(
    private readonly relay: RelayConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(m: ApnsMessage): Promise<ApnsResult> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.relay.url}/v1/push`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.relay.key}`, 'content-type': 'application/json' },
        body: JSON.stringify(m),
        signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (e) {
      const timeout = (e as Error).name === 'TimeoutError';
      return relayFail(
        0,
        timeout ? 'Przekaźnik nie odpowiedział w 10 s' : 'Brak połączenia z przekaźnikiem',
        {
          retryable: true,
        },
      );
    }
    const text = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403)
      return relayFail(res.status, 'RelayUnauthorized', { credentialError: true });
    if (res.status === 429 || res.status >= 500)
      return relayFail(res.status, `Relay HTTP ${res.status}`, { retryable: true });
    if (res.status !== 200) return relayFail(res.status, relayReason(text, res.status), {});
    const parsed = parseResult(text);
    return parsed ?? relayFail(res.status, 'Nieprawidłowa odpowiedź przekaźnika', { retryable: true });
  }

  forget() {
    /* przekaźnik sam trzyma token dostawcy */
  }
}

/** Sprawdzenie klucza przed zapisem w panelu: GET /v1/whoami. */
export async function relayWhoami(
  relay: RelayConfig,
  fetchFn: typeof fetch = fetch,
): Promise<{ client: string; bundleId: string | null }> {
  let res: Response;
  try {
    res = await fetchFn(`${relay.url}/v1/whoami`, {
      headers: { authorization: `Bearer ${relay.key}` },
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    throw new Error('Nie udało się połączyć z przekaźnikiem. Sprawdź adres.');
  }
  if (res.status === 401 || res.status === 403) throw new Error('Przekaźnik odrzucił klucz.');
  if (!res.ok) throw new Error(`Przekaźnik odpowiedział HTTP ${res.status}.`);
  const body = (await res.json().catch(() => null)) as { client?: unknown; bundleId?: unknown } | null;
  if (typeof body?.client !== 'string') throw new Error('To nie wygląda na przekaźnik push Agents Project.');
  return { client: body.client, bundleId: typeof body.bundleId === 'string' ? body.bundleId : null };
}

function parseResult(text: string): ApnsResult | null {
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (b.ok === true) return { ok: true, apnsId: typeof b.apnsId === 'string' ? b.apnsId : null };
  if (b.ok !== false || typeof b.reason !== 'string') return null;
  return {
    ok: false,
    status: typeof b.status === 'number' ? b.status : 0,
    reason: b.reason,
    retryable: b.retryable === true,
    dropToken: b.dropToken === true,
    credentialError: b.credentialError === true,
  };
}

function relayReason(text: string, status: number): string {
  try {
    const p = JSON.parse(text) as { detail?: unknown; title?: unknown };
    if (typeof p.detail === 'string') return `Relay: ${p.detail}`;
    if (typeof p.title === 'string') return `Relay: ${p.title}`;
  } catch {
    /* bez treści */
  }
  return `Relay HTTP ${status}`;
}

function relayFail(
  status: number,
  reason: string,
  f: Partial<{ retryable: boolean; credentialError: boolean }>,
): ApnsResult {
  return {
    ok: false,
    status,
    reason,
    retryable: f.retryable ?? false,
    dropToken: false,
    credentialError: f.credentialError ?? false,
  };
}
