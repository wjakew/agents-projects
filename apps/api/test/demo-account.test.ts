import { events, mobileDevices, users } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';
import { Phone, PHONE_PW as PW } from './phone';

/** Konto pokazowe (ADR-026): logowanie bez TOTP tylko na serwerze z DEMO_ACCOUNTS=true. */

const DEMO = 'recenzja@firma.pl';
const NEW_PW = 'nowe-bardzo-tajne-haslo-2';

function client(t: TestApp, cookie: string) {
  return (m: 'get' | 'post' | 'patch' | 'delete', p: string, b?: object) =>
    t.http()[m](`/api/v1${p}`).set('Cookie', cookie).send(b);
}

describe('serwer bez DEMO_ACCOUNTS', () => {
  let t: TestApp;
  let web: ReturnType<typeof client>;
  let demoId: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    await t.createUser('anna@firma.pl', PW, 'admin');
    web = client(t, await t.login('anna@firma.pl', PW));
    demoId = await t.createUser(DEMO, PW, 'member', 'Recenzent');
  });

  it('nie pozwala włączyć flagi, a flaga z bazy nie zwalnia z TOTP', async () => {
    expect((await web('get', '/users/settings').expect(200)).body).toEqual({ demoAccounts: false });
    const r = await web('patch', `/users/${demoId}`, { demo: true }).expect(409);
    expect(r.body.detail).toContain('DEMO_ACCOUNTS');

    await t.db.update(users).set({ demo: true }).where(eq(users.id, demoId));
    const login = await t.http().post('/api/v1/auth/login').send({ email: DEMO, password: PW }).expect(200);
    expect(login.body).toEqual({ status: 'totp_required' });
  });
});

describe('serwer z DEMO_ACCOUNTS=true', () => {
  let t: TestApp;
  let web: ReturnType<typeof client>;
  let demoId: string;
  let appKey: string;

  beforeAll(async () => {
    t = await startApp({ DEMO_ACCOUNTS: 'true' });
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    await t.createUser('anna@firma.pl', PW, 'admin');
    web = client(t, await t.login('anna@firma.pl', PW));
    demoId = await t.createUser(DEMO, PW, 'member', 'Recenzent', { totp: false });
    appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
  });

  const loginWeb = async () => {
    const r = await t.http().post('/api/v1/auth/login').send({ email: DEMO, password: PW }).expect(200);
    expect(r.body).toEqual({ status: 'ok' });
    return client(t, String(r.headers['set-cookie']).split(';')[0]!);
  };

  it('administrator włącza flagę, a zmiana trafia do dziennika', async () => {
    expect((await web('get', '/users/settings').expect(200)).body).toEqual({ demoAccounts: true });
    const r = await web('patch', `/users/${demoId}`, { demo: true }).expect(200);
    expect(r.body).toMatchObject({ id: demoId, demo: true });
    const [e] = await t.db.select().from(events).where(eq(events.type, 'user.updated'));
    expect(e?.data).toEqual({ demo: [false, true] });
  });

  it('konto pokazowe nie może być administratorem', async () => {
    const admin = await t.createUser('ewa@firma.pl', PW, 'admin', 'Ewa');
    expect((await web('patch', `/users/${admin}`, { demo: true }).expect(409)).body.detail).toContain(
      'administratora',
    );
    await web('patch', `/users/${demoId}`, { demo: true }).expect(200);
    await web('patch', `/users/${demoId}`, { role: 'admin' }).expect(409);
    // Rola nadana z pominięciem API też nie zwalnia administratora z TOTP.
    await t.db.update(users).set({ role: 'admin' }).where(eq(users.id, demoId));
    const login = await t.http().post('/api/v1/auth/login').send({ email: DEMO, password: PW }).expect(200);
    expect(login.body).toEqual({ status: 'ok' });
    const me = await client(t, String(login.headers['set-cookie']).split(';')[0]!)('get', '/auth/me');
    expect(me.body).toMatchObject({ setup: 'totp', demo: false });
  });

  it('przeglądarka: logowanie samym hasłem, pełny dostęp, bez zmiany hasła i TOTP', async () => {
    await web('patch', `/users/${demoId}`, { demo: true }).expect(200);
    const demo = await loginWeb();
    expect((await demo('get', '/auth/me').expect(200)).body).toMatchObject({
      setup: null,
      demo: true,
      totpEnabled: false,
    });
    await demo('get', '/projects').expect(200);
    const logins = await t.db.select().from(events).where(eq(events.actorId, demoId));
    expect(logins.find((e) => e.type === 'auth.login')?.data).toMatchObject({
      method: 'password',
      demo: true,
    });

    const pw = await demo('post', '/auth/password', { currentPassword: PW, newPassword: NEW_PW }).expect(403);
    expect(pw.body.detail).toBe('Na koncie pokazowym nie można zmienić hasła.');
    await demo('post', '/auth/totp/setup').expect(403);
  });

  it('z włączonym TOTP konto pokazowe też nie potrzebuje drugiego kroku; po wyłączeniu flagi wraca', async () => {
    await t.db.update(users).set({ demo: true }).where(eq(users.id, demoId));
    await t.createUser('jan@firma.pl', PW, 'member', 'Jan');
    await t.db.update(users).set({ demo: true }).where(eq(users.email, 'jan@firma.pl'));
    const r = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'jan@firma.pl', password: PW })
      .expect(200);
    expect(r.body).toEqual({ status: 'ok' });

    await web('patch', `/users/${demoId}`, { demo: false }).expect(200);
    const after = await t.http().post('/api/v1/auth/login').send({ email: DEMO, password: PW }).expect(200);
    const me = await client(t, String(after.headers['set-cookie']).split(';')[0]!)('get', '/auth/me');
    expect(me.body).toMatchObject({ setup: 'totp', demo: false });
  });

  it('aplikacja: logowanie bez kodu i bez step-upu; zmiana hasła zablokowana', async () => {
    await web('patch', `/users/${demoId}`, { demo: true }).expect(200);
    const a = new Phone(t, appKey);
    const b = new Phone(t, appKey);
    const r = await a.login(DEMO);
    expect(r).toMatchObject({ status: 'ok' });
    await b.login(DEMO);

    // Po 10 minutach zwykłe konto musiałoby potwierdzić kodem; pokazowe nie ma czym.
    await t.db
      .update(mobileDevices)
      .set({ authTime: new Date(Date.now() - 11 * 60_000) })
      .where(eq(mobileDevices.id, a.deviceId));
    await a.req('delete', `/mobile/devices/${b.deviceId}`, { dpop: true }).expect(204);
    const pw = await a.req('post', '/auth/password', {
      body: { currentPassword: PW, newPassword: NEW_PW },
      dpop: true,
    });
    expect(pw.status).toBe(403);
  });
});
