import { events } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sessionCookie, startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
const admin = { name: 'Anna Nowak', email: 'Anna@Firma.pl', password: PW };

describe('pierwsze uruchomienie', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('bez kont pozwala utworzyć administratora, który od razu konfiguruje TOTP', async () => {
    expect((await t.http().get('/api/v1/onboarding').expect(200)).body).toEqual({
      needsAdmin: true,
      tokenRequired: false,
    });
    await t
      .http()
      .post('/api/v1/onboarding/admin')
      .send({ ...admin, password: 'krotkie' })
      .expect(400);
    const r = await t.http().post('/api/v1/onboarding/admin').send(admin).expect(201);
    const cookie = sessionCookie(r.headers['set-cookie']);
    const me = await t.http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
    expect(me.body).toMatchObject({ email: 'anna@firma.pl', role: 'admin', setup: 'totp' });
    await t.http().get('/api/v1/tasks').set('Cookie', cookie).expect(403);
    expect((await t.http().get('/api/v1/onboarding').expect(200)).body.needsAdmin).toBe(false);
    const log = await t.db.select().from(events).where(eq(events.type, 'user.created'));
    expect(log[0]?.data).toMatchObject({ via: 'onboarding', role: 'admin' });
  });

  it('po utworzeniu pierwszego konta kreator jest zamknięty, także przy równoległych żądaniach', async () => {
    const results = await Promise.all(
      ['a', 'b', 'c'].map((x) =>
        t
          .http()
          .post('/api/v1/onboarding/admin')
          .send({ ...admin, email: `${x}@firma.pl` }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    await t.http().post('/api/v1/onboarding/admin').send(admin).expect(409);
  });
});

describe('pierwsze uruchomienie z SETUP_TOKEN', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp({ SETUP_TOKEN: 'tajny-token-instalacji' });
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('wymaga poprawnego tokenu', async () => {
    expect((await t.http().get('/api/v1/onboarding').expect(200)).body.tokenRequired).toBe(true);
    await t.http().post('/api/v1/onboarding/admin').send(admin).expect(403);
    const bad = await t
      .http()
      .post('/api/v1/onboarding/admin')
      .send({ ...admin, token: 'zly' })
      .expect(403);
    expect(bad.body.errors[0].path).toBe('token');
    await t
      .http()
      .post('/api/v1/onboarding/admin')
      .send({ ...admin, token: 'tajny-token-instalacji' })
      .expect(201);
  });
});
