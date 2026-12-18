import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { events, mobileDevices, mobileSettings, pushDeliveries } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';
import { Phone, PHONE_PW as PW } from './phone';

/*
 * Tryb przekaźnika push (ADR-031): atrapa agents-project-push-api odpowiada jak prawdziwy przekaźnik
 * (ApnsResult), a serwer obsługuje wynik tak samo jak odpowiedź APNs w trybie bezpośrednim.
 */

const P8 = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString();
const CREDS = { keyP8: P8, keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'pl.firma.agents' };
const KEY = `ap_rly_${'k'.repeat(40)}`;
const TOKEN_A = 'a1'.repeat(32);

type Seen = {
  auth: string | undefined;
  body: { token: string; payload: { pushId?: string; test?: boolean } };
};
const seen: Seen[] = [];
let reply: { status: number; body: unknown } | null = null;
let relay: http.Server;
let relayUrl: string;

let t: TestApp;
let admin: string;
let piotrId: string;
let appKey: string;

beforeAll(async () => {
  relay = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d: string) => {
      body += d;
    });
    req.on('end', () => {
      const send = (status: number, b: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(b));
      };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { title: 'Nieprawidłowy klucz' });
      if (req.url === '/v1/whoami') return send(200, { client: 'Pakumi', bundleId: 'pl.firma.agents' });
      if (req.url === '/v1/push' && req.method === 'POST') {
        seen.push({ auth: req.headers.authorization, body: JSON.parse(body) });
        if (reply) return send(reply.status, reply.body);
        return send(200, { ok: true, apnsId: 'relay-apns-id' });
      }
      send(404, {});
    });
  });
  await new Promise<void>((r) => relay.listen(0, '127.0.0.1', r));
  relayUrl = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
  // Tryb bezpośredni nie może przypadkiem trafić do Apple: atrapa APNs pod nieużywanym adresem.
  t = await startApp({ APNS_ORIGIN: 'http://127.0.0.1:9' });
});
afterAll(async () => {
  await t.close();
  await new Promise<void>((r) => relay.close(() => r()));
});
beforeEach(async () => {
  await t.reset();
  seen.length = 0;
  reply = null;
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  piotrId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  admin = await t.login('anna@firma.pl', PW);
  appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
  await web('post', '/projects', { key: 'WEB', name: 'Strona' }).expect(201);
});

const web = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, b?: object) =>
  t.http()[m](`/api/v1${p}`).set('Cookie', admin).send(b);
const saveRelay = () => web('put', '/mobile/admin/push-relay', { url: relayUrl, key: KEY }).expect(200);
const useRelay = async () => {
  await saveRelay();
  return web('put', '/mobile/admin/push-mode', { mode: 'relay' }).expect(200);
};
const eventsOf = (type: string) => t.db.select().from(events).where(eq(events.type, type));

async function piotrPhone() {
  const phone = new Phone(t, appKey);
  await phone.login('piotr@firma.pl');
  await phone
    .req('put', '/mobile/devices/current/push', { body: { token: TOKEN_A, environment: 'sandbox' } })
    .expect(200);
  return phone;
}
const assignToPiotr = () =>
  web('post', '/tasks', { title: 'Logowanie', projectKey: 'WEB', assigneeId: piotrId }).expect(201);

async function until<T>(f: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await f();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Warunek nie spełnił się w 5 s');
}
const delivery = (pred: (d: typeof pushDeliveries.$inferSelect) => boolean) =>
  until(async () => (await t.db.select().from(pushDeliveries)).find(pred));

describe('tryb wysyłki i przekaźnik w panelu', () => {
  it('domyślnie tryb bezpośredni; bez danych przekaźnika nie da się na niego przełączyć', async () => {
    const s = (await web('get', '/mobile/admin/settings').expect(200)).body.push;
    expect(s).toMatchObject({
      mode: 'direct',
      active: false,
      configured: false,
      relay: { configured: false, url: null, client: null },
    });
    const bad = await web('put', '/mobile/admin/push-mode', { mode: 'relay' }).expect(400);
    expect(bad.body.errors[0].path).toBe('mode');
    expect(await eventsOf('mobile.push_mode.updated')).toHaveLength(0);
  });

  it('zapis sprawdza klucz w przekaźniku, szyfruje go i nie zmienia trybu', async () => {
    const wrong = await web('put', '/mobile/admin/push-relay', {
      url: relayUrl,
      key: `ap_rly_${'x'.repeat(40)}`,
    }).expect(400);
    expect(wrong.body.errors[0]).toMatchObject({ path: 'key' });
    const ok = (await saveRelay()).body;
    expect(ok).toMatchObject({
      mode: 'direct',
      active: false,
      relay: { configured: true, url: relayUrl, client: 'Pakumi' },
    });
    expect(JSON.stringify(ok)).not.toContain(KEY);
    const [s] = await t.db.select().from(mobileSettings);
    expect(s!.pushRelayKeyEnc).toMatch(/^v1\./);
    expect(s!.pushRelayKeyEnc).not.toContain('ap_rly_');
    const [e] = await eventsOf('mobile.push_relay.updated');
    expect(e!.data).toMatchObject({ url: relayUrl, client: 'Pakumi' });
    expect(JSON.stringify(e!.data)).not.toContain(KEY);
  });

  it('przełączenie w obie strony zostawia dane drugiego trybu; zdarzenia', async () => {
    await web('put', '/mobile/admin/push-credentials', CREDS).expect(200);
    const relayOn = (await useRelay()).body;
    expect(relayOn).toMatchObject({ mode: 'relay', active: true, configured: true });
    const back = (await web('put', '/mobile/admin/push-mode', { mode: 'direct' }).expect(200)).body;
    expect(back).toMatchObject({ mode: 'direct', active: true, relay: { configured: true } });
    expect((await eventsOf('mobile.push_mode.updated')).map((e) => e.data)).toEqual(
      expect.arrayContaining([
        { from: 'direct', to: 'relay' },
        { from: 'relay', to: 'direct' },
      ]),
    );
    await web('delete', '/mobile/admin/push-relay').expect(200);
    expect(await eventsOf('mobile.push_relay.removed')).toHaveLength(1);
  });
});

describe('wysyłka przez przekaźnik', () => {
  it('powiadomienie idzie do przekaźnika z kluczem; test z panelu też', async () => {
    await useRelay();
    await piotrPhone();
    await assignToPiotr();
    const d = await delivery((x) => x.status !== 'pending');
    expect(d).toMatchObject({ status: 'sent', apnsId: 'relay-apns-id', attempts: 1 });
    expect(seen[0]).toMatchObject({ auth: `Bearer ${KEY}`, body: { token: TOKEN_A } });
    expect(seen[0]!.body.payload.pushId).toBe(d.pushId);

    const phone = new Phone(t, appKey);
    await phone.login();
    await phone.req('put', '/mobile/devices/current/push', {
      body: { token: 'b2'.repeat(32), environment: 'production' },
    });
    const r = (await web('post', '/mobile/admin/push-credentials/test').expect(200)).body;
    expect(r.devices[0]).toMatchObject({ ok: true });
    expect(seen.at(-1)!.body.payload.test).toBe(true);
    const [e] = await eventsOf('mobile.push_credentials.tested');
    expect(e!.data).toMatchObject({ ok: true, mode: 'relay' });
  });

  it('token odrzucony przez Apple (wynik z przekaźnika): push wyłączony na urządzeniu', async () => {
    await useRelay();
    const phone = await piotrPhone();
    reply = {
      status: 200,
      body: {
        ok: false,
        status: 410,
        reason: 'Unregistered',
        retryable: false,
        dropToken: true,
        credentialError: false,
      },
    };
    await assignToPiotr();
    const d = await delivery((x) => x.status !== 'pending');
    expect(d).toMatchObject({ status: 'failed', error: 'Unregistered' });
    const [dev] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(dev!.apnsToken).toBeNull();
  });

  it('przekaźnik niedostępny: wysyłka czeka na ponowienie; odrzucony klucz: błąd dla administratora', async () => {
    await useRelay();
    await piotrPhone();
    reply = { status: 503, body: {} };
    await assignToPiotr();
    const d = await delivery((x) => x.attempts >= 1);
    expect(d).toMatchObject({ status: 'pending', error: 'Relay HTTP 503' });

    await t.db.delete(pushDeliveries);
    reply = { status: 401, body: {} };
    await assignToPiotr();
    const d2 = await delivery((x) => x.status !== 'pending');
    expect(d2).toMatchObject({ status: 'failed', error: 'RelayUnauthorized' });
    expect((await web('get', '/mobile/admin/settings').expect(200)).body.push.lastError).toBe(
      'RelayUnauthorized',
    );
  });

  it('bez danych aktywnego trybu nie powstają wysyłki, nawet gdy drugi tryb ma dane', async () => {
    await saveRelay();
    await piotrPhone();
    await assignToPiotr();
    await new Promise((r) => setTimeout(r, 300));
    expect(await t.db.select().from(pushDeliveries)).toHaveLength(0);
    expect(seen).toHaveLength(0);
  });
});
