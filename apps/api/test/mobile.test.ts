import { appKeys, events } from '@ap/db';
import { parseConnectUri } from '@ap/shared';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp, WEB } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
});

const as = (cookie: string) => ({
  get: (p: string) => t.http().get(`/api/v1${p}`).set('Cookie', cookie),
  post: (p: string, b: object = {}) => t.http().post(`/api/v1${p}`).set('Cookie', cookie).send(b),
  patch: (p: string, b: object) => t.http().patch(`/api/v1${p}`).set('Cookie', cookie).send(b),
});
const handshake = (key?: string, version?: string) => {
  const r = t.http().post('/api/v1/mobile/handshake');
  if (key) r.set('X-App-Key', key);
  if (version) r.set('X-App-Version', version);
  return r;
};
async function createKey(name = 'Zespół produktowy', expiresAt?: string) {
  const res = await as(admin).post('/mobile/admin/keys', { name, expiresAt }).expect(201);
  return res.body as {
    key: { id: string; prefix: string; status: string };
    secret: string;
    connectUri: string;
  };
}

describe('wizytówka serwera', () => {
  it('jest publiczna, stała dla instancji i bez danych wrażliwych', async () => {
    const a = (await t.http().get('/api/v1/mobile/server').expect(200)).body;
    expect(a).toMatchObject({
      service: 'agents-project',
      name: 'Agents Project',
      api: { current: 'v1', supported: ['v1'] },
      mobile: { enabled: true, minAppVersion: '1.0.0' },
    });
    expect(a.instanceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(a).sort()).toEqual([
      'api',
      'instanceId',
      'mobile',
      'name',
      'service',
      'time',
      'version',
    ]);
    const b = (await t.http().get('/api/v1/mobile/server').expect(200)).body;
    expect(b.instanceId).toBe(a.instanceId);
  });
});

describe('klucze aplikacji', () => {
  it('administrator tworzy klucz; sekret i kod QR tylko w odpowiedzi na utworzenie', async () => {
    const k = await createKey();
    expect(k.secret).toMatch(/^ap_app_[A-Za-z0-9_-]{40}$/);
    expect(k.key).toMatchObject({
      name: 'Zespół produktowy',
      status: 'active',
      prefix: k.secret.slice(0, 11),
    });
    expect(parseConnectUri(k.connectUri)).toEqual({ server: WEB, key: k.secret });
    const list = (await as(admin).get('/mobile/admin/keys').expect(200)).body;
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(k.secret);
    const [row] = await t.db.select().from(appKeys);
    expect(row!.secretHash).not.toContain(k.secret);
  });

  it('każda zmiana zapisuje zdarzenie bez sekretu', async () => {
    const k = await createKey();
    await as(admin).post(`/mobile/admin/keys/${k.key.id}/rotate`, { graceDays: 0 }).expect(201);
    const evs = await t.db.select().from(events).where(like(events.type, 'mobile.%'));
    expect(evs.map((e) => e.type).sort()).toEqual(['mobile.app_key.created', 'mobile.app_key.rotated']);
    expect(evs.every((e) => e.actorId === adminId)).toBe(true);
    expect(JSON.stringify(evs)).not.toContain(k.secret);
  });

  it('tylko administrator: member dostaje 403, bez sesji 401', async () => {
    await as(member).get('/mobile/admin/keys').expect(403);
    await as(member).post('/mobile/admin/keys', { name: 'x' }).expect(403);
    await as(member).patch('/mobile/admin/settings', { enabled: false }).expect(403);
    await t.http().get('/api/v1/mobile/admin/keys').expect(401);
  });

  it('odrzuca datę wygaśnięcia z przeszłości', async () => {
    const res = await as(admin)
      .post('/mobile/admin/keys', { name: 'Stary', expiresAt: '2020-01-01T00:00:00Z' })
      .expect(400);
    expect(res.body.errors[0].path).toBe('expiresAt');
  });
});

describe('handshake', () => {
  it('zwraca zasady dla poprawnego klucza', async () => {
    const k = await createKey();
    const res = await handshake(k.secret, '1.0.0 (42)').expect(200);
    expect(res.body).toMatchObject({
      name: 'Agents Project',
      appKey: { name: 'Zespół produktowy', prefix: k.key.prefix, expiresAt: null },
      policy: { idleDays: 30, maxDays: 180, requireBiometric: true, pushContentMode: 'private' },
      push: { available: false },
    });
  });

  it('brak, zły format, nieznany albo odwołany klucz: 401', async () => {
    await handshake().expect(401);
    await handshake('ap_app_krotki').expect(401);
    await handshake(`ap_app_${'x'.repeat(40)}`).expect(401);
    const k = await createKey();
    await as(admin).post(`/mobile/admin/keys/${k.key.id}/revoke`, {}).expect(200);
    const res = await handshake(k.secret).expect(401);
    expect(res.body.detail).toBe('Nieprawidłowy, wygasły lub odwołany klucz aplikacji');
  });

  it('wygasły klucz nie działa', async () => {
    const k = await createKey();
    await t.db
      .update(appKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(appKeys.id, k.key.id));
    await handshake(k.secret).expect(401);
  });

  it('rotacja: stary klucz działa w okresie przejściowym, potem nie', async () => {
    const old = await createKey();
    const fresh = (await as(admin).post(`/mobile/admin/keys/${old.key.id}/rotate`, {}).expect(201)).body;
    expect(fresh.key.rotatedFromId).toBe(old.key.id);
    await handshake(old.secret).expect(200);
    await handshake(fresh.secret).expect(200);
    const list = (await as(admin).get('/mobile/admin/keys').expect(200)).body as {
      id: string;
      status: string;
    }[];
    expect(list.find((k) => k.id === old.key.id)!.status).toBe('grace');
    // Ponowna rotacja zastąpionego klucza nie ma sensu.
    await as(admin).post(`/mobile/admin/keys/${old.key.id}/rotate`, {}).expect(400);
    await t.db
      .update(appKeys)
      .set({ graceUntil: new Date(Date.now() - 1000) })
      .where(eq(appKeys.id, old.key.id));
    await handshake(old.secret).expect(401);
    await handshake(fresh.secret).expect(200);
  });

  it('rotacja bez okresu przejściowego od razu odwołuje stary klucz', async () => {
    const old = await createKey();
    await as(admin).post(`/mobile/admin/keys/${old.key.id}/rotate`, { graceDays: 0 }).expect(201);
    await handshake(old.secret).expect(401);
  });

  it('wyłączona aplikacja: 403, wizytówka pokazuje enabled=false', async () => {
    const k = await createKey();
    await as(admin).patch('/mobile/admin/settings', { enabled: false }).expect(200);
    const res = await handshake(k.secret).expect(403);
    expect(res.body.detail).toBe('Aplikacja mobilna jest wyłączona na tym serwerze');
    const info = (await t.http().get('/api/v1/mobile/server').expect(200)).body;
    expect(info.mobile.enabled).toBe(false);
  });

  it('wersja poniżej minimalnej: 426 /problems/app-outdated', async () => {
    const k = await createKey();
    await as(admin).patch('/mobile/admin/settings', { minAppVersion: '1.2.0' }).expect(200);
    const res = await handshake(k.secret, '1.1.9 (7)').expect(426);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ type: '/problems/app-outdated', minAppVersion: '1.2.0' });
    await handshake(k.secret, '1.2.0').expect(200);
  });
});

describe('zasady', () => {
  it('zapis zmienia tylko podane pola i zapisuje zdarzenie z różnicą', async () => {
    const before = (await as(admin).get('/mobile/admin/settings').expect(200)).body;
    const after = (
      await as(admin)
        .patch('/mobile/admin/settings', { name: 'Agents Project · Firma', idleDays: 14 })
        .expect(200)
    ).body;
    expect(after).toMatchObject({ name: 'Agents Project · Firma', idleDays: 14, maxDays: 180 });
    expect(after.instanceId).toBe(before.instanceId);
    const [e] = await t.db.select().from(events).where(eq(events.type, 'mobile.settings.updated'));
    expect(e!.data).toEqual({
      changes: {
        name: { from: 'Agents Project', to: 'Agents Project · Firma' },
        idleDays: { from: 30, to: 14 },
      },
    });
  });

  it('limit sesji nie krótszy niż zapisana bezczynność', async () => {
    await as(admin).patch('/mobile/admin/settings', { idleDays: 60 }).expect(200);
    await as(admin).patch('/mobile/admin/settings', { maxDays: 30 }).expect(400);
    await as(admin).patch('/mobile/admin/settings', { maxDays: 0 }).expect(200);
  });

  it('zapis bez zmian nie tworzy zdarzenia', async () => {
    await as(admin).patch('/mobile/admin/settings', { idleDays: 30 }).expect(200);
    expect(await t.db.select().from(events).where(eq(events.type, 'mobile.settings.updated'))).toHaveLength(
      0,
    );
  });
});
