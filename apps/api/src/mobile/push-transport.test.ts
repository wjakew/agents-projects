import { describe, expect, it } from 'vitest';
import { RelayTransport, relayWhoami } from './push-transport';

const RELAY = { url: 'http://relay.test', key: 'ap_rly_abcdefghijklmnopqrstuvwxyz' };
const MSG = { token: 'a1'.repeat(32), environment: 'sandbox' as const, payload: { aps: {} } };

/** Atrapa fetch: zapisuje żądanie i odpowiada podanym statusem i treścią (albo rzuca błąd sieci). */
function fake(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (status === 0) throw new TypeError('fetch failed');
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('RelayTransport', () => {
  it('wysyła wiadomość z kluczem i przekazuje wynik przekaźnika bez zmian', async () => {
    const f = fake(200, { ok: true, apnsId: 'id-1' });
    expect(await new RelayTransport(RELAY, f.fn).send(MSG)).toEqual({ ok: true, apnsId: 'id-1' });
    expect(f.calls[0]!.url).toBe('http://relay.test/v1/push');
    expect((f.calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${RELAY.key}`);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual(MSG);

    const drop = fake(200, {
      ok: false,
      status: 410,
      reason: 'Unregistered',
      retryable: false,
      dropToken: true,
      credentialError: false,
    });
    expect(await new RelayTransport(RELAY, drop.fn).send(MSG)).toMatchObject({
      ok: false,
      reason: 'Unregistered',
      dropToken: true,
    });
  });

  it('awaria przekaźnika: ponowienie; odrzucony klucz: błąd danych dostępowych', async () => {
    for (const [status, body] of [
      [0, ''],
      [503, ''],
      [429, ''],
      [200, 'nie-json'],
    ] as const)
      expect(await new RelayTransport(RELAY, fake(status, body).fn).send(MSG)).toMatchObject({
        ok: false,
        retryable: true,
        dropToken: false,
        credentialError: false,
      });
    expect(await new RelayTransport(RELAY, fake(401, {}).fn).send(MSG)).toMatchObject({
      ok: false,
      reason: 'RelayUnauthorized',
      retryable: false,
      credentialError: true,
    });
    expect(
      await new RelayTransport(RELAY, fake(400, { detail: 'Za duża treść' }).fn).send(MSG),
    ).toMatchObject({ ok: false, reason: 'Relay: Za duża treść', retryable: false });
  });

  it('whoami: nazwa klienta albo czytelny błąd', async () => {
    expect(await relayWhoami(RELAY, fake(200, { client: 'Pakumi', bundleId: 'pl.x.y' }).fn)).toEqual({
      client: 'Pakumi',
      bundleId: 'pl.x.y',
    });
    await expect(relayWhoami(RELAY, fake(401, {}).fn)).rejects.toThrow('odrzucił klucz');
    await expect(relayWhoami(RELAY, fake(0, '').fn)).rejects.toThrow('Nie udało się połączyć');
    await expect(relayWhoami(RELAY, fake(200, { hello: 1 }).fn)).rejects.toThrow('nie wygląda');
  });
});
