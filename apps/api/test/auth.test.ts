import { events } from '@ap/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp, WEB } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(() => t.reset());

describe('logowanie i sesje', () => {
  it('endpointy wymagają sesji', async () => {
    const res = await t.http().get('/api/v1/auth/me').expect(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ status: 401, title: 'Wymagane uwierzytelnienie' });
  });

  it('health jest publiczny', async () => {
    const r = await t.http().get('/api/v1/health').expect(200);
    expect(r.body.status).toBe('ok');
    const ready = await t.http().get('/api/v1/health/ready').expect(200);
    expect(ready.body.checks).toEqual({ database: true, redis: true });
  });

  it('odrzuca złe hasło i nieistniejące konto tym samym komunikatem', async () => {
    await t.createUser('anna@firma.pl', PW);
    const a = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'anna@firma.pl', password: 'zle' })
      .expect(401);
    const b = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'brak@firma.pl', password: 'zle' })
      .expect(401);
    expect(a.body.detail).toBe(b.body.detail);
  });

  it('waliduje dane wejściowe i zwraca listę błędów', async () => {
    const res = await t.http().post('/api/v1/auth/login').send({ email: 'nie-email' }).expect(400);
    expect(res.body.errors.map((e: { path: string }) => e.path)).toEqual(['email', 'password']);
  });

  it('loguje, ustawia bezpieczne ciasteczko, zwraca /me, wylogowuje', async () => {
    // Bez TOTP: logowanie od razu daje sesję (w trybie konfiguracji konta, /me i wylogowanie działają).
    await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak', { totp: false });
    const res = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: ' Anna@Firma.pl ', password: PW })
      .expect(200);
    const raw = String(res.headers['set-cookie']);
    expect(raw).toContain('HttpOnly');
    expect(raw).toContain('SameSite=Lax');
    const cookie = raw.split(';')[0]!;
    const me = await t.http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    expect(me.body).toMatchObject({ email: 'anna@firma.pl', name: 'Anna Nowak', role: 'admin' });
    await t.http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(204);
    await t.http().get('/api/v1/auth/me').set('Cookie', cookie).expect(401);
    const log = await t.db.select().from(events);
    expect(log.map((e) => e.type)).toContain('auth.login');
  });

  it('blokuje żądania zmieniające dane z obcej domeny (CSRF)', async () => {
    await t.createUser('anna@firma.pl', PW);
    const cookie = await t.login('anna@firma.pl', PW);
    await t
      .http()
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .set('Origin', 'https://zly.example')
      .expect(403);
    await t.http().post('/api/v1/auth/logout').set('Cookie', cookie).set('Origin', WEB).expect(204);
  });

  it('reset hasła: nie zdradza istnienia konta, zmienia hasło i unieważnia sesje', async () => {
    await t.createUser('anna@firma.pl', PW);
    const old = await t.login('anna@firma.pl', PW);
    await t.http().post('/api/v1/auth/password-reset').send({ email: 'brak@firma.pl' }).expect(204);
    expect(t.mail.sent).toHaveLength(0);
    await t.http().post('/api/v1/auth/password-reset').send({ email: 'anna@firma.pl' }).expect(204);
    const token = t.mail.lastToken('reset-password');
    await t.http().post(`/api/v1/auth/password-reset/${token}`).send({ password: 'krotkie' }).expect(400);
    const NEW = 'nowe-bardzo-dlugie-haslo';
    await t.http().post(`/api/v1/auth/password-reset/${token}`).send({ password: NEW }).expect(204);
    await t.http().post(`/api/v1/auth/password-reset/${token}`).send({ password: NEW }).expect(404);
    await t.http().get('/api/v1/auth/me').set('Cookie', old).expect(401);
    await t.http().post('/api/v1/auth/login').send({ email: 'anna@firma.pl', password: PW }).expect(401);
    await t.login('anna@firma.pl', NEW);
  });

  it('ogranicza liczbę prób logowania (429)', async () => {
    process.env.AUTH_RATE_LIMIT = '3';
    try {
      const body = { email: 'limit@firma.pl', password: 'zle' };
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++)
        statuses.push((await t.http().post('/api/v1/auth/login').send(body)).status);
      expect(statuses.at(-1)).toBe(429);
      expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(3);
    } finally {
      process.env.AUTH_RATE_LIMIT = '1000';
    }
  });
});
