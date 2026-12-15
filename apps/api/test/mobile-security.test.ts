import { randomUUID } from 'node:crypto';
import { appKeys, mobileDevices, mobileTokens } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildMobileOpenApi } from '../src/docs/openapi-mobile';
import { startApp, type TestApp } from './helpers';
import { Phone, PHONE_PW as PW } from './phone';

/**
 * Przekrojowe testy bezpieczeństwa modułu mobilnego (M4): każdy endpoint z kontraktu, rozdzielenie kanałów
 * (przeglądarka, agent, aplikacja), sekrety tylko jako skróty, koniec sesji po zablokowaniu konta.
 */

let t: TestApp;
let admin: string;
let appKey: string;
let piotrId: string;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  piotrId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  admin = await t.login('anna@firma.pl', PW);
  appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
});

const web = (m: 'get' | 'post' | 'patch' | 'delete', p: string, b?: object, cookie = admin) =>
  t.http()[m](`/api/v1${p}`).set('Cookie', cookie).send(b);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const doc = buildMobileOpenApi();
const ROUTES = Object.entries(doc.paths).flatMap(([p, ops]) =>
  Object.keys(ops as object)
    .filter((m) => m !== 'parameters')
    .map((m) => ({
      method: m as Method,
      path: p.replace('{id}', randomUUID()).replace('{pushId}', `ap_psh_${'A'.repeat(43)}`),
      label: `${m.toUpperCase()} ${p}`,
      admin: p.startsWith('/mobile/admin'),
    })),
);
const APP_ROUTES = ROUTES.filter((r) => !r.admin && r.path !== '/mobile/server');
const typeOf = (r: { body: { type?: string } }) => r.body.type;

describe('każdy endpoint z kontraktu', () => {
  it('bez klucza aplikacji: 401 app-key-invalid, także z ważnym tokenem urządzenia', async () => {
    const phone = new Phone(t, appKey);
    await phone.login();
    for (const r of APP_ROUTES) {
      for (const access of ['', phone.access]) {
        const req = t.http()[r.method](`/api/v1${r.path}`).set('X-App-Version', phone.version);
        if (access)
          req.set('Authorization', `Bearer ${access}`).set('DPoP', phone.proof(r.method, r.path, access));
        const res = await req.send({});
        // Walidacja treści (400) może przyjść przed kluczem, a bez tokenu zwykłe 401: nie zdradzają niczego.
        const ok =
          res.status === 400 ||
          (res.status === 401 && (!access || typeOf(res) === '/problems/app-key-invalid'));
        expect([r.label, !!access, res.status, typeOf(res), ok]).toEqual([
          r.label,
          !!access,
          res.status,
          typeOf(res),
          true,
        ]);
      }
    }
  });

  it('bez sesji: nigdy 2xx ani 5xx, także ze śmieciami w treści', async () => {
    // Handshake i wyzwanie App Attest z kluczem aplikacji działają przed logowaniem z założenia.
    const open = ['/mobile/server', '/mobile/handshake', '/mobile/attest/challenge'];
    for (const r of ROUTES.filter((x) => !open.includes(x.path))) {
      const res = await t
        .http()
        [r.method](`/api/v1${r.path}`)
        .set('X-App-Key', appKey)
        .set('X-App-Version', '1.0.0 (1)')
        .set('Content-Type', 'application/json')
        .send('{"email":{"$ne":null},"refreshToken":["x"],"__proto__":{"admin":true}}');
      expect([r.label, res.status >= 400 && res.status < 500]).toEqual([r.label, true]);
    }
  });

  it('administracja aplikacją: członek zespołu dostaje 403 z przeglądarki i z aplikacji', async () => {
    const member = await t.login('piotr@firma.pl', PW);
    const phone = new Phone(t, appKey);
    await phone.login('piotr@firma.pl');
    for (const r of ROUTES.filter((x) => x.admin)) {
      const a = await t.http()[r.method](`/api/v1${r.path}`).set('Cookie', member).send({});
      const b = await phone.req(r.method, r.path, { body: {}, dpop: true });
      expect([r.label, a.status, b.status]).toEqual([r.label, 403, 403]);
    }
  });
});

describe('rozdzielenie kanałów', () => {
  it('klucz agenta nie otwiera endpointów aplikacji, sesja przeglądarki nie odświeża tokenów', async () => {
    const { secret } = (
      await web('post', '/agents', {
        name: 'Hermes',
        description: 'Asystent',
        permissions: { tasks: ['read'], projects: ['read'] },
        scope: { mode: 'all', standalone: true },
      }).expect(201)
    ).body;
    const asAgent = await t
      .http()
      .get('/api/v1/mobile/bootstrap')
      .set('Authorization', `Bearer ${secret}`)
      .set('X-App-Key', appKey);
    expect([401, 403]).toContain(asAgent.status);
    const asWeb = await web('get', '/mobile/bootstrap');
    expect([400, 401, 403]).toContain(asWeb.status);
    expect(asWeb.body).not.toHaveProperty('me');
  });

  it('token urządzenia nie działa jako ciasteczko ani z dopisanym znakiem', async () => {
    const phone = new Phone(t, appKey);
    await phone.login();
    await t.http().get('/api/v1/auth/me').set('Cookie', `ap_session=${phone.access}`).expect(401);
    const tampered = `${phone.access.slice(0, -1)}${phone.access.endsWith('A') ? 'B' : 'A'}`;
    const r = await t
      .http()
      .get('/api/v1/mobile/bootstrap')
      .set('X-App-Key', appKey)
      .set('X-App-Version', phone.version)
      .set('Authorization', `Bearer ${tampered}`);
    expect([r.status, typeOf(r)]).toEqual([401, '/problems/session-expired']);
  });
});

describe('sekrety i sesje', () => {
  it('baza ma tylko skróty kluczy i tokenów; odpowiedzi nie zdradzają kluczy urządzenia', async () => {
    const phone = new Phone(t, appKey);
    await phone.login();
    await phone.req('put', '/mobile/devices/current/push', {
      body: { token: 'c3'.repeat(32), environment: 'production' },
    });
    const dump = JSON.stringify([await t.db.select().from(mobileTokens), await t.db.select().from(appKeys)]);
    for (const s of [phone.access, phone.refresh, appKey]) expect(dump).not.toContain(s.slice(8));
    const mine = JSON.stringify((await phone.req('get', '/mobile/devices').expect(200)).body);
    const all = JSON.stringify((await web('get', '/mobile/admin/devices').expect(200)).body);
    for (const body of [mine, all]) {
      expect(body).not.toContain('c3c3c3');
      expect(body).not.toMatch(/dpopJkt|apnsToken|tokenHash|attestKeyId/);
    }
  });

  it('wygasły token dostępu: 401 session-expired, refresh działa dalej', async () => {
    const phone = new Phone(t, appKey);
    await phone.login();
    await t.db
      .update(mobileTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(mobileTokens.kind, 'access'));
    expect(typeOf(await phone.req('get', '/mobile/bootstrap').expect(401))).toBe('/problems/session-expired');
    phone.take((await phone.doRefresh().expect(200)).body);
    await phone.req('get', '/mobile/bootstrap').expect(200);
  });

  it('zablokowanie konta przez administratora kończy sesje urządzeń od razu', async () => {
    const phone = new Phone(t, appKey);
    await phone.login('piotr@firma.pl');
    await web('patch', `/users/${piotrId}`, { status: 'disabled' }).expect(200);
    await phone.req('get', '/mobile/bootstrap').expect(401);
    const r = await phone.doRefresh();
    expect(r.status).toBe(401);
    const [d] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(d!.revokedAt).not.toBeNull();
  });

  it('wylogowane urządzenie: ani dostęp, ani refresh, ani push', async () => {
    const phone = new Phone(t, appKey);
    await phone.login();
    const { access, refresh } = phone;
    await phone.req('post', '/mobile/auth/logout', { dpop: true }).expect(204);
    phone.access = access;
    phone.refresh = refresh;
    await phone.req('get', '/mobile/bootstrap').expect(401);
    await phone.doRefresh().expect(401);
    await phone
      .req('put', '/mobile/devices/current/push', {
        body: { token: 'd4'.repeat(32), environment: 'production' },
      })
      .expect(401);
  });
});
