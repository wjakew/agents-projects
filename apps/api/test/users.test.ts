import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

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

const patch = (cookie: string, id: string, body: object) =>
  t.http().patch(`/api/v1/users/${id}`).set('Cookie', cookie).send(body);

describe('użytkownicy i role', () => {
  it('lista jest dostępna dla każdego zalogowanego, bez hashy haseł', async () => {
    await t.createUser('ola@firma.pl', PW, 'viewer', 'Ola Wiśniewska');
    const viewer = await t.login('ola@firma.pl', PW);
    const res = await t.http().get('/api/v1/users').set('Cookie', viewer).expect(200);
    expect(res.body).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('argon2');
  });

  it('nie pozwala odebrać roli ani zablokować ostatniego administratora', async () => {
    await patch(admin, adminId, { role: 'member' }).expect(409);
    await patch(admin, adminId, { status: 'disabled' }).expect(409);
  });

  it('pozwala na wielu administratorów i zmianę ról', async () => {
    const id = await t.createUser('marek@firma.pl', PW, 'member', 'Marek Zieliński');
    const res = await patch(admin, id, { role: 'admin' }).expect(200);
    expect(res.body.role).toBe('admin');
    await patch(admin, adminId, { role: 'member' }).expect(200);
  });

  it('zablokowanie konta kończy jego sesje', async () => {
    const id = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
    const member = await t.login('piotr@firma.pl', PW);
    await patch(member, adminId, { role: 'viewer' }).expect(403);
    await patch(admin, id, { status: 'disabled' }).expect(200);
    await t.http().get('/api/v1/auth/me').set('Cookie', member).expect(401);
    const res = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'piotr@firma.pl', password: PW })
      .expect(403);
    expect(res.body.detail).toContain('zablokowane');
  });

  it('waliduje identyfikator i treść zmiany', async () => {
    await patch(admin, 'nie-uuid', { role: 'admin' }).expect(400);
    await patch(admin, adminId, {}).expect(400);
    await patch(admin, adminId, { role: 'owner' }).expect(400);
  });
});
