import { events, users } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { timeStep, totpAt } from '../src/auth/totp';
import { mfaCookie, sessionCookie, startApp, type TestApp, totpNow } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin');
  admin = await t.login('anna@firma.pl', PW);
});

const api = (cookie: string) => ({
  get: (p: string) => t.http().get(`/api/v1${p}`).set('Cookie', cookie),
  post: (p: string, body: object = {}) => t.http().post(`/api/v1${p}`).set('Cookie', cookie).send(body),
});

/** Hasło → bilet drugiego kroku. */
async function passwordStep(email: string, password = PW) {
  const r = await t.http().post('/api/v1/auth/login').send({ email, password }).expect(200);
  expect(r.body).toEqual({ status: 'totp_required' });
  expect(String(r.headers['set-cookie'])).not.toContain('ap_session=');
  return mfaCookie(r.headers['set-cookie']);
}
const secondStep = (mfa: string, body: object) =>
  t.http().post('/api/v1/auth/login/totp').set('Cookie', mfa).send(body);

/** Włącza TOTP w sesji konfiguracji; zwraca sekret i kody zapasowe. */
async function enroll(cookie: string) {
  const s = await api(cookie).post('/auth/totp/setup').expect(200);
  expect(s.body.uri).toMatch(/^otpauth:\/\/totp\/Agents%20Project%3A/);
  const r = await api(cookie)
    .post('/auth/totp/enable', { code: totpAt(s.body.secret, timeStep()) })
    .expect(200);
  return { secret: s.body.secret as string, codes: r.body.codes as string[] };
}

describe('logowanie z TOTP', () => {
  it('po haśle wymaga kodu; zły kod odrzuca, dobry daje sesję, powtórka kodu nie działa', async () => {
    await t.db.update(users).set({ totpLastStep: null }).where(eq(users.id, adminId));
    const mfa = await passwordStep('anna@firma.pl');
    await secondStep(mfa, { code: '12345' }).expect(400);
    const bad = await secondStep(mfa, { code: totpNow(undefined, 5) }).expect(401);
    expect(bad.body.detail).toBe('Nieprawidłowy kod z aplikacji');
    const code = totpNow();
    const ok = await secondStep(mfa, { code }).expect(200);
    const cookie = sessionCookie(ok.headers['set-cookie']);
    expect((await api(cookie).get('/auth/me').expect(200)).body).toMatchObject({
      setup: null,
      totpEnabled: true,
    });
    // Bilet jest jednorazowy, a ten sam kod nie zadziała drugi raz nawet z nowym biletem.
    await secondStep(mfa, { code }).expect(401);
    const mfa2 = await passwordStep('anna@firma.pl');
    await secondStep(mfa2, { code }).expect(401);
  });

  it('drugi krok bez biletu albo po 5 błędnych kodach wymaga ponownego hasła', async () => {
    await t.http().post('/api/v1/auth/login/totp').send({ code: '123456' }).expect(401);
    const mfa = await passwordStep('anna@firma.pl');
    for (let i = 0; i < 5; i++) await secondStep(mfa, { code: totpNow(undefined, 7 + i) }).expect(401);
    const r = await secondStep(mfa, { code: totpNow() }).expect(401);
    expect(r.body.detail).toContain('ponownie');
  });

  it('kod zapasowy loguje jeden raz', async () => {
    await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal', { totp: false });
    const setup = await t.login('piotr@firma.pl', PW);
    const { codes } = await enroll(setup);
    expect(codes).toHaveLength(10);
    const mfa = await passwordStep('piotr@firma.pl');
    const ok = await secondStep(mfa, { recoveryCode: codes[0]!.toUpperCase() }).expect(200);
    const me = await api(sessionCookie(ok.headers['set-cookie'])).get('/auth/me').expect(200);
    expect(me.body.recoveryCodesLeft).toBe(9);
    const again = await secondStep(await passwordStep('piotr@firma.pl'), { recoveryCode: codes[0] }).expect(
      401,
    );
    expect(again.body.detail).toContain('wykorzystany');
  });
});

describe('konfiguracja konta', () => {
  it('bez TOTP sesja działa tylko na konfigurację; włączenie odblokowuje aplikację i kończy inne sesje', async () => {
    await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal', { totp: false });
    const other = await t.login('piotr@firma.pl', PW);
    const cookie = await t.login('piotr@firma.pl', PW);
    expect((await api(cookie).get('/auth/me').expect(200)).body).toMatchObject({
      setup: 'totp',
      totpEnabled: false,
    });
    const blocked = await api(cookie).get('/tasks').expect(403);
    expect(blocked.body.detail).toContain('weryfikację dwuetapową');
    await api(cookie).post('/auth/totp/enable', { code: '123456' }).expect(400); // brak setup
    const s = await api(cookie).post('/auth/totp/setup').expect(200);
    await api(cookie)
      .post('/auth/totp/enable', { code: totpAt(s.body.secret, timeStep() + 9) })
      .expect(400);
    await api(cookie)
      .post('/auth/totp/enable', { code: totpAt(s.body.secret, timeStep()) })
      .expect(200);
    await api(cookie).get('/tasks').expect(200);
    await api(other).get('/auth/me').expect(401);
    await api(cookie).post('/auth/totp/setup').expect(409);
    const log = await t.db.select().from(events);
    expect(log.map((e) => e.type)).toContain('auth.totp_enabled');
  });

  it('nowe kody zapasowe wymagają aktualnego kodu i unieważniają poprzednie', async () => {
    await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal', { totp: false });
    const cookie = await t.login('piotr@firma.pl', PW);
    const { secret, codes } = await enroll(cookie);
    await api(cookie)
      .post('/auth/totp/recovery-codes', { code: totpAt(secret, timeStep() + 9) })
      .expect(400);
    const r = await api(cookie)
      .post('/auth/totp/recovery-codes', { code: totpAt(secret, timeStep() + 1) })
      .expect(200);
    expect(r.body.codes).toHaveLength(10);
    await secondStep(await passwordStep('piotr@firma.pl'), { recoveryCode: codes[1] }).expect(401);
    await secondStep(await passwordStep('piotr@firma.pl'), { recoveryCode: r.body.codes[0] }).expect(200);
  });
});

describe('konta tworzone przez administratora', () => {
  it('hasło tymczasowe → własne hasło → TOTP → aplikacja', async () => {
    const res = await api(admin)
      .post('/users', { email: 'Tomasz@Firma.pl', name: 'Tomasz Lis', role: 'member' })
      .expect(201);
    expect(res.body.user).toMatchObject({
      email: 'tomasz@firma.pl',
      role: 'member',
      mustChangePassword: true,
      totpEnabled: false,
    });
    const temp = res.body.password as string;
    expect(temp).toMatch(/^[\w]{4}(-[\w]{4}){3}$/);
    await api(admin).post('/users', { email: 'tomasz@firma.pl', name: 'Inny', role: 'viewer' }).expect(409);

    const cookie = await t.login('tomasz@firma.pl', temp);
    expect((await api(cookie).get('/auth/me').expect(200)).body.setup).toBe('password');
    const blocked = await api(cookie).get('/projects').expect(403);
    expect(blocked.body.detail).toContain('hasło');
    // TOTP dopiero po haśle? Kolejność wymusza interfejs; serwer odrzuca tylko hasło tymczasowe ponownie.
    await api(cookie).post('/auth/setup/password', { newPassword: temp }).expect(400);
    await api(cookie).post('/auth/setup/password', { newPassword: 'nowe-mocne-haslo-42' }).expect(204);
    expect((await api(cookie).get('/auth/me').expect(200)).body.setup).toBe('totp');
    await api(cookie).post('/auth/setup/password', { newPassword: 'jeszcze-inne-haslo-7' }).expect(400);
    await enroll(cookie);
    await api(cookie).get('/projects').expect(200);
    // Stare hasło już nie działa.
    await t.http().post('/api/v1/auth/login').send({ email: 'tomasz@firma.pl', password: temp }).expect(401);
    const log = await t.db.select().from(events).where(eq(events.type, 'user.created'));
    expect(log[0]?.data).toMatchObject({ via: 'admin', role: 'member' });
  });

  it('tylko administrator tworzy konta i resetuje TOTP', async () => {
    await t.createUser('ola@firma.pl', PW, 'member', 'Ola Wiśniewska');
    const member = await t.login('ola@firma.pl', PW);
    await api(member).post('/users', { email: 'x@firma.pl', name: 'X Y', role: 'member' }).expect(403);
    await api(member).post(`/users/${adminId}/reset-totp`).expect(403);
    await api(admin).post('/users', { email: 'zly', name: 'X', role: 'owner' }).expect(400);
  });

  it('reset TOTP przez administratora kończy sesje i wymusza ponowną konfigurację', async () => {
    const id = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
    const piotr = await t.login('piotr@firma.pl', PW);
    await api(admin).post(`/users/${adminId}/reset-totp`).expect(409);
    await api(admin).post(`/users/${id}/reset-totp`).expect(204);
    await api(piotr).get('/auth/me').expect(401);
    const list = await api(admin).get('/users').expect(200);
    expect(list.body.find((u: { id: string }) => u.id === id).totpEnabled).toBe(false);
    // Logowanie samym hasłem → sesja konfiguracji.
    const r = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'piotr@firma.pl', password: PW })
      .expect(200);
    expect(r.body.status).toBe('ok');
    const cookie = sessionCookie(r.headers['set-cookie']);
    expect((await api(cookie).get('/auth/me').expect(200)).body.setup).toBe('totp');
    const log = await t.db.select().from(events).where(eq(events.type, 'user.totp_reset'));
    expect(log).toHaveLength(1);
  });
});
