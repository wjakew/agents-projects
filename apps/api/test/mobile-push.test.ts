import { generateKeyPairSync } from 'node:crypto';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { events, mobileDevices, mobileSettings, notifications, pushDeliveries } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inQuietHours } from '../src/mobile/push.service';
import { startApp, type TestApp } from './helpers';
import { Phone, PHONE_PW as PW } from './phone';

const P8 = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString();
const CREDS = { keyP8: P8, keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'pl.firma.agents' };
const TOKEN_A = 'a1'.repeat(32);
const TOKEN_B = 'b2'.repeat(32);

/** Atrapa APNs: zapisuje żądania, odpowiada według tokenu urządzenia. */
type Aps = { alert: { title: string; body: string }; sound?: string; 'interruption-level'?: string };
type Payload = { aps: Aps; pushId?: string; path?: string; test?: boolean };
type Seen = { token: string; headers: http2.IncomingHttpHeaders; payload: Payload };
const seen: Seen[] = [];
const replies = new Map<string, { status: number; reason: string }>();
let apns: http2.Http2Server;

let t: TestApp;
let admin: string;
let piotrId: string;
let appKey: string;

beforeAll(async () => {
  apns = http2.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d: string) => {
      body += d;
    });
    req.on('end', () => {
      const token = String(req.headers[':path']).split('/').pop()!;
      seen.push({ token, headers: req.headers, payload: JSON.parse(body || '{}') });
      const r = replies.get(token);
      res.writeHead(r?.status ?? 200, { 'apns-id': String(req.headers['apns-id'] ?? 'x') });
      res.end(r ? JSON.stringify({ reason: r.reason }) : '');
    });
  });
  await new Promise<void>((r) => apns.listen(0, '127.0.0.1', r));
  t = await startApp({ APNS_ORIGIN: `http://127.0.0.1:${(apns.address() as AddressInfo).port}` });
});
afterAll(async () => {
  await t.close();
  await new Promise<void>((r) => apns.close(() => r()));
});
beforeEach(async () => {
  await t.reset();
  seen.length = 0;
  replies.clear();
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  piotrId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  admin = await t.login('anna@firma.pl', PW);
  appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
  await web('post', '/projects', { key: 'WEB', name: 'Strona' }).expect(201);
});

const web = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, b?: object) =>
  t.http()[m](`/api/v1${p}`).set('Cookie', admin).send(b);
const configure = () => web('put', '/mobile/admin/push-credentials', CREDS).expect(200);

async function piotrPhone(token = TOKEN_A) {
  const phone = new Phone(t, appKey);
  await phone.login('piotr@firma.pl');
  await phone
    .req('put', '/mobile/devices/current/push', { body: { token, environment: 'sandbox' } })
    .expect(200);
  return phone;
}
const assignToPiotr = (title = 'Logowanie') =>
  web('post', '/tasks', { title, projectKey: 'WEB', assigneeId: piotrId }).expect(201);

/** Czeka, aż worker zakończy wysyłki (dispatcher po zdarzeniu, potem kolejka). */
async function settled(n = 1) {
  for (let i = 0; i < 100; i++) {
    const rows = await t.db.select().from(pushDeliveries);
    if (rows.length >= n && rows.every((r) => r.status !== 'pending')) return rows;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Wysyłki push nie zakończyły się w 5 s');
}
const eventsOf = (type: string) => t.db.select().from(events).where(eq(events.type, type));

describe('dane APNs w panelu', () => {
  it('zapisuje klucz zaszyfrowany, nigdy go nie zwraca; zły klucz to błąd pola', async () => {
    const bad = await web('put', '/mobile/admin/push-credentials', {
      ...CREDS,
      keyP8: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
    }).expect(400);
    expect(bad.body.errors[0].path).toBe('keyP8');
    const ok = await configure();
    expect(ok.body).toMatchObject({
      configured: true,
      keyId: 'ABC123DEFG',
      teamId: 'TEAM123456',
      lastError: null,
    });
    expect(JSON.stringify(ok.body)).not.toContain('PRIVATE KEY');
    const [s] = await t.db.select().from(mobileSettings);
    expect(s!.apnsKeyEnc).toMatch(/^v1\./);
    expect(s!.apnsKeyEnc).not.toContain('PRIVATE');
    const [e] = await eventsOf('mobile.push_credentials.updated');
    expect(JSON.stringify(e!.data)).not.toContain('PRIVATE');
    expect((await web('get', '/mobile/admin/settings').expect(200)).body.push.configured).toBe(true);
    await web('delete', '/mobile/admin/push-credentials').expect(200);
    expect((await web('get', '/mobile/admin/settings').expect(200)).body.push.configured).toBe(false);
  });

  it('test wysyła na urządzenia administratora i zapisuje wynik', async () => {
    await configure();
    expect((await web('post', '/mobile/admin/push-credentials/test').expect(400)).body.detail).toContain(
      'Nie masz urządzenia',
    );
    const phone = new Phone(t, appKey);
    await phone.login();
    await phone.req('put', '/mobile/devices/current/push', {
      body: { token: TOKEN_B, environment: 'production' },
    });
    const r = (await web('post', '/mobile/admin/push-credentials/test').expect(200)).body;
    expect(r.devices).toEqual([{ id: phone.deviceId, name: 'iPhone (Anna)', ok: true, error: null }]);
    expect(r.status).toMatchObject({ lastTestOk: true });
    expect(seen.at(-1)).toMatchObject({ token: TOKEN_B, payload: { test: true } });
    expect(seen.at(-1)!.headers['apns-topic']).toBe('pl.firma.agents');
  });
});

describe('wysyłka powiadomień', () => {
  it('przypisanie zadania: push w trybie prywatnym, treść tylko z serwera dla odbiorcy', async () => {
    await configure();
    const phone = await piotrPhone();
    expect(await eventsOf('mobile.device.push_enabled')).toHaveLength(1);
    await assignToPiotr();
    const [d] = await settled();
    expect(d).toMatchObject({ status: 'sent', attempts: 1 });
    const push = seen.find((s) => s.token === TOKEN_A)!;
    expect(push.payload.aps).toMatchObject({
      alert: { title: 'Agents Project', body: 'Nowe powiadomienie' },
      badge: 1,
      'mutable-content': 1,
      category: 'AP_REPLY',
      sound: 'default',
    });
    // Apple nie widzi tytułu zadania ani klucza.
    expect(JSON.stringify(push.payload)).not.toContain('Logowanie');
    expect(JSON.stringify(push.payload)).not.toContain('WEB-1');
    expect(push.payload.pushId).toMatch(/^ap_psh_/);

    const c = (await phone.req('get', `/mobile/push/${push.payload.pushId}`).expect(200)).body;
    expect(c).toMatchObject({ type: 'assigned', objectKey: 'WEB-1', path: '/tasks?task=WEB-1' });
    expect(c.title).toContain('Logowanie');
    // Inna osoba z tym samym pushId: 404.
    const anna = new Phone(t, appKey);
    await anna.login();
    await anna.req('get', `/mobile/push/${push.payload.pushId}`).expect(404);
    // Zadanie w koszu: treść już niedostępna.
    await web('delete', '/tasks/WEB-1').expect(204);
    await phone.req('get', `/mobile/push/${push.payload.pushId}`).expect(404);
  });

  it('tryb pełny i godziny ciszy; wyłączony typ nie wysyła nic', async () => {
    await configure();
    await web('patch', '/mobile/admin/settings', { pushContentMode: 'full' }).expect(200);
    const phone = await piotrPhone();
    await phone
      .req('patch', '/mobile/devices/current/preferences', {
        body: { quietHours: { start: '00:00', end: '23:59', timeZone: 'Europe/Warsaw' } },
      })
      .expect(200);
    await assignToPiotr('Raport');
    await settled();
    const push = seen.at(-1)!;
    expect(push.payload.aps.alert.title).toContain('Raport');
    expect(push.payload.path).toBe('/tasks?task=WEB-1');
    expect(push.payload.aps['interruption-level']).toBe('passive');
    expect(push.payload.aps.sound).toBeUndefined();

    await phone
      .req('patch', '/mobile/devices/current/preferences', { body: { pushTypes: ['mention'] } })
      .expect(200);
    await assignToPiotr('Drugie');
    await new Promise((r) => setTimeout(r, 300));
    expect(await t.db.select().from(pushDeliveries)).toHaveLength(1);
  });

  it('bez danych APNs nie powstają wysyłki', async () => {
    await piotrPhone();
    await assignToPiotr();
    await new Promise((r) => setTimeout(r, 300));
    expect(await t.db.select().from(pushDeliveries)).toHaveLength(0);
  });

  it('token odrzucony przez Apple: push wyłączony na urządzeniu, zdarzenie', async () => {
    await configure();
    const phone = await piotrPhone();
    replies.set(TOKEN_A, { status: 410, reason: 'Unregistered' });
    await assignToPiotr();
    const [d] = await settled();
    expect(d).toMatchObject({ status: 'failed', error: 'Unregistered' });
    const [dev] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(dev!.apnsToken).toBeNull();
    const [e] = await eventsOf('mobile.device.push_disabled');
    expect(e!.data).toMatchObject({ reason: 'apns:Unregistered' });
  });

  it('zły klucz po stronie Apple: błąd w stanie danych APNs dla administratora', async () => {
    await configure();
    await piotrPhone();
    replies.set(TOKEN_A, { status: 403, reason: 'InvalidProviderToken' });
    await assignToPiotr();
    await settled();
    expect((await web('get', '/mobile/admin/settings').expect(200)).body.push.lastError).toBe(
      'InvalidProviderToken',
    );
  });

  it('ten sam token na nowym logowaniu przechodzi z poprzedniego urządzenia', async () => {
    await configure();
    const old = await piotrPhone();
    const fresh = await piotrPhone();
    const rows = await t.db.select().from(mobileDevices);
    expect(rows.find((r) => r.id === old.deviceId)!.apnsToken).toBeNull();
    expect(rows.find((r) => r.id === fresh.deviceId)!.apnsToken).toBe(TOKEN_A);
    await assignToPiotr();
    await settled();
    expect(seen.filter((s) => s.token === TOKEN_A)).toHaveLength(1);
  });
});

describe('akcje z powiadomienia', () => {
  it('odpowiedź komentarzem i przeczytanie; akceptacja tylko dla propozycji', async () => {
    const phone = await piotrPhone();
    await assignToPiotr();
    const [n] = await t.db.select().from(notifications).where(eq(notifications.recipientId, piotrId));
    await phone
      .req('post', `/mobile/notifications/${n!.id}/actions`, { body: { action: 'accept' } })
      .expect(400);
    await phone
      .req('post', `/mobile/notifications/${n!.id}/actions`, { body: { action: 'reply', body: 'Biorę to' } })
      .expect(204);
    const comments = (await web('get', '/tasks/WEB-1/comments').expect(200)).body;
    expect(comments.at(-1)).toMatchObject({ body: 'Biorę to', author: { name: 'Piotr Kowal' } });
    const [read] = await t.db.select().from(notifications).where(eq(notifications.id, n!.id));
    expect(read!.readAt).not.toBeNull();
    const [e] = await eventsOf('comment.created');
    expect(e!.data).toMatchObject({ via: 'mobile', deviceId: phone.deviceId });
    // Cudze powiadomienie: 404.
    const anna = new Phone(t, appKey);
    await anna.login();
    await anna
      .req('post', `/mobile/notifications/${n!.id}/actions`, { body: { action: 'read' } })
      .expect(404);
  });
});

describe('godziny ciszy', () => {
  it('przedział przez północ i w strefie telefonu', () => {
    const at = (iso: string) => new Date(iso);
    const q = { start: '22:00', end: '07:00', timeZone: 'Europe/Warsaw' };
    expect(inQuietHours(q, at('2026-12-15T22:30:00+01:00'))).toBe(true);
    expect(inQuietHours(q, at('2026-12-15T06:59:00+01:00'))).toBe(true);
    expect(inQuietHours(q, at('2026-12-15T12:00:00+01:00'))).toBe(false);
    // 18:00 w Warszawie to 12:00 w Nowym Jorku.
    expect(inQuietHours({ ...q, timeZone: 'America/New_York' }, at('2026-12-15T18:00:00+01:00'))).toBe(false);
    expect(inQuietHours({ ...q, timeZone: 'Asia/Tokyo' }, at('2026-12-15T16:00:00+01:00'))).toBe(true);
    expect(inQuietHours(null)).toBe(false);
  });
});
