import { events, mobileDevices } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { attestClientDataHash } from '../src/mobile/app-attest';
import { jwkThumbprint } from '../src/mobile/dpop';
import { type AttestOptions, makeAttestation, TEST_ATTEST_ROOT } from './attest-fixture';
import { startApp, type TestApp, totpNow } from './helpers';
import { allowSameCode, Phone, PHONE_PW as PW } from './phone';

const APP = 'ABCDE12345.pl.firma.agents';
let t: TestApp;
let admin: string;
let appKey: string;

beforeAll(async () => {
  t = await startApp({ APP_ATTEST_ROOT_PEM: TEST_ATTEST_ROOT });
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  admin = await t.login('anna@firma.pl', PW);
  appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
});

const web = (m: 'get' | 'post' | 'patch', p: string, b?: object) =>
  t.http()[m](`/api/v1${p}`).set('Cookie', admin).send(b);
const policy = (b: object) => web('patch', '/mobile/admin/settings', b);

/** Wyzwanie z serwera i poświadczenie „z telefonu” dla jego klucza DPoP. */
async function attestFor(phone: Phone, o: Partial<AttestOptions> & { jktOf?: Phone } = {}) {
  const { challenge } = (await phone.req('post', '/mobile/attest/challenge').expect(200)).body;
  const jkt = jwkThumbprint((o.jktOf ?? phone).jwk);
  const a = makeAttestation({ appId: APP, clientDataHash: attestClientDataHash(challenge, jkt), ...o });
  return { attestation: { challenge, keyId: a.keyId, attestation: a.attestation }, key: a.key };
}
const login = (phone: Phone, extra: object = {}, password = PW) =>
  phone.req('post', '/mobile/auth/login', {
    body: {
      email: 'anna@firma.pl',
      password,
      device: { name: 'iPhone', model: 'iPhone17,1', osVersion: '19.2', appVersion: '1.0.0' },
      dpopJwk: phone.jwk,
      ...extra,
    },
    dpop: true,
  });
const typeOf = (r: { body: { type?: string } }) => r.body.type;

describe('App Attest', () => {
  it('bez identyfikatora aplikacji: brak wyzwań i nie da się wymagać', async () => {
    const phone = new Phone(t, appKey);
    expect((await phone.req('post', '/mobile/handshake').expect(200)).body.attest).toEqual({
      available: false,
    });
    expect(typeOf(await phone.req('post', '/mobile/attest/challenge').expect(404))).toBe(
      '/problems/attestation-unavailable',
    );
    const r = await policy({ requireAttest: true }).expect(400);
    expect(r.body.errors[0]).toMatchObject({ path: 'appId' });
    await policy({ appId: 'pl.firma' }).expect(400);
  });

  it('wymagany: bez poświadczenia odmowa jeszcze przed sprawdzeniem hasła', async () => {
    await policy({ appId: APP, requireAttest: true }).expect(200);
    const phone = new Phone(t, appKey);
    expect((await phone.req('post', '/mobile/handshake').expect(200)).body.attest).toEqual({
      available: true,
    });
    const r = await login(phone, {}, 'złe-hasło').expect(403);
    expect(typeOf(r)).toBe('/problems/attestation-required');
  });

  it('poprawne poświadczenie: urządzenie oznaczone, zdarzenie z środowiskiem', async () => {
    await policy({ appId: APP, requireAttest: true }).expect(200);
    const phone = new Phone(t, appKey);
    const { attestation } = await attestFor(phone);
    await phone.login('anna@firma.pl', PW, { attestation });
    const [d] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(d).toMatchObject({ attestKeyId: attestation.keyId, attestEnv: 'production' });
    const [e] = await t.db.select().from(events).where(eq(events.type, 'mobile.device.registered'));
    expect(e!.data).toMatchObject({ attest: 'production' });
    const list = (await phone.req('get', '/mobile/devices').expect(200)).body;
    expect(list[0].attest).toBe('production');
  });

  it('odrzuca: powtórzone wyzwanie, cudzy klucz DPoP, inna aplikacja, ponownie użyty klucz', async () => {
    await policy({ appId: APP, requireAttest: true }).expect(200);
    const a = new Phone(t, appKey);
    const first = await attestFor(a);
    await a.login('anna@firma.pl', PW, { attestation: first.attestation });

    // To samo wyzwanie drugi raz.
    const again = await login(new Phone(t, appKey), { attestation: first.attestation }).expect(403);
    expect(typeOf(again)).toBe('/problems/attestation-invalid');
    expect(again.body.detail).toContain('wyzwanie');

    // Poświadczenie przechwycone z telefonu A, użyte z innym kluczem DPoP.
    const b = new Phone(t, appKey);
    const stolen = await attestFor(b, { jktOf: a });
    expect((await login(b, { attestation: stolen.attestation }).expect(403)).body.detail).toContain(
      'wyzwania',
    );

    // Poświadczenie wystawione dla innej aplikacji.
    const c = new Phone(t, appKey);
    const other = await attestFor(c, { appId: 'ZZZZZ99999.pl.obcy' });
    expect((await login(c, { attestation: other.attestation }).expect(403)).body.detail).toContain(
      'innej aplikacji',
    );

    // Ten sam klucz App Attest na drugim urządzeniu.
    const d = new Phone(t, appKey);
    const copy = await attestFor(d, { key: first.key });
    expect((await login(d, { attestation: copy.attestation }).expect(403)).body.detail).toContain(
      'już użyty',
    );
  });

  it('niewymagany: bez poświadczenia logowanie działa, podane musi być prawdziwe', async () => {
    await policy({ appId: APP }).expect(200);
    const plain = new Phone(t, appKey);
    await plain.login();
    expect((await plain.req('get', '/mobile/devices').expect(200)).body[0].attest).toBeNull();
    const bad = new Phone(t, appKey);
    const x = await attestFor(bad, { tamper: 'issuer' });
    expect(typeOf(await login(bad, { attestation: x.attestation }).expect(403))).toBe(
      '/problems/attestation-invalid',
    );
    const dev = new Phone(t, appKey);
    const y = await attestFor(dev, { env: 'development' });
    await dev.login('anna@firma.pl', PW, { attestation: y.attestation });
    const [row] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, dev.deviceId));
    expect(row!.attestEnv).toBe('development');
  });

  it('włączenie wymogu między krokami logowania unieważnia bilet bez App Attest', async () => {
    await policy({ appId: APP }).expect(200);
    const phone = new Phone(t, appKey);
    const r1 = await login(phone).expect(200);
    expect(r1.body.status).toBe('totp_required');
    await policy({ requireAttest: true }).expect(200);
    await allowSameCode(t);
    const r2 = await phone
      .req('post', '/mobile/auth/login/totp', {
        body: { mfaTicket: r1.body.mfaTicket, code: totpNow() },
        dpop: true,
      })
      .expect(401);
    expect(typeOf(r2)).toBe('/problems/session-expired');
  });
});
