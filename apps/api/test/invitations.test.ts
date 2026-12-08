import { invitations } from '@ap/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sessionCookie, startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  await t.createUser('anna@firma.pl', PW, 'admin');
  admin = await t.login('anna@firma.pl', PW);
});

const invite = (cookie: string, email: string, role = 'member') =>
  t.http().post('/api/v1/invitations').set('Cookie', cookie).send({ email, role });

describe('zaproszenia', () => {
  it('pełna ścieżka: admin zaprasza, osoba zakłada konto i jest zalogowana', async () => {
    const res = await invite(admin, 'Tomasz@Firma.pl').expect(201);
    expect(res.body).toMatchObject({ email: 'tomasz@firma.pl', role: 'member', status: 'pending' });
    expect(t.mail.sent[0]?.to).toBe('tomasz@firma.pl');
    const token = t.mail.lastToken('invite');

    const preview = await t.http().get(`/api/v1/invitations/token/${token}`).expect(200);
    expect(preview.body).toMatchObject({ email: 'tomasz@firma.pl', role: 'member' });

    await t
      .http()
      .post(`/api/v1/invitations/token/${token}/accept`)
      .send({ name: 'Tomasz Lis', password: 'krotkie' })
      .expect(400);
    const acc = await t
      .http()
      .post(`/api/v1/invitations/token/${token}/accept`)
      .send({ name: 'Tomasz Lis', password: PW })
      .expect(201);
    const me = await t
      .http()
      .get('/api/v1/auth/me')
      .set('Cookie', sessionCookie(acc.headers['set-cookie']))
      .expect(200);
    expect(me.body).toMatchObject({ email: 'tomasz@firma.pl', name: 'Tomasz Lis', role: 'member' });

    // Token jednorazowy, zaproszenie znika z listy, logowanie działa.
    await t.http().get(`/api/v1/invitations/token/${token}`).expect(404);
    const list = await t.http().get('/api/v1/invitations').set('Cookie', admin).expect(200);
    expect(list.body).toHaveLength(0);
    await t.login('tomasz@firma.pl', PW);
  });

  it('tylko administrator zaprasza i widzi zaproszenia', async () => {
    await t.createUser('ola@firma.pl', PW, 'member', 'Ola Wiśniewska');
    const member = await t.login('ola@firma.pl', PW);
    await invite(member, 'x@firma.pl').expect(403);
    await t.http().get('/api/v1/invitations').set('Cookie', member).expect(403);
  });

  it('odrzuca zaproszenie dla istniejącego konta', async () => {
    await invite(admin, 'ANNA@firma.pl').expect(409);
  });

  it('ponowne zaproszenie i resend unieważniają stary link', async () => {
    await invite(admin, 'tomasz@firma.pl').expect(201);
    const first = t.mail.lastToken('invite');
    const res = await invite(admin, 'tomasz@firma.pl', 'viewer').expect(201);
    const second = t.mail.lastToken('invite');
    await t.http().get(`/api/v1/invitations/token/${first}`).expect(404);
    await t.http().get(`/api/v1/invitations/token/${second}`).expect(200);
    await t.http().post(`/api/v1/invitations/${res.body.id}/resend`).set('Cookie', admin).expect(200);
    await t.http().get(`/api/v1/invitations/token/${second}`).expect(404);
    await t
      .http()
      .get(`/api/v1/invitations/token/${t.mail.lastToken('invite')}`)
      .expect(200);
  });

  it('odwołane i wygasłe zaproszenie nie działa', async () => {
    const res = await invite(admin, 'tomasz@firma.pl').expect(201);
    const token = t.mail.lastToken('invite');
    await t.http().post(`/api/v1/invitations/${res.body.id}/revoke`).set('Cookie', admin).expect(204);
    await t.http().get(`/api/v1/invitations/token/${token}`).expect(404);

    await invite(admin, 'piotr@firma.pl').expect(201);
    const t2 = t.mail.lastToken('invite');
    await t.db.update(invitations).set({ expiresAt: new Date(Date.now() - 1000) });
    await t
      .http()
      .post(`/api/v1/invitations/token/${t2}/accept`)
      .send({ name: 'Piotr Kowal', password: PW })
      .expect(404);
    const list = await t.http().get('/api/v1/invitations').set('Cookie', admin).expect(200);
    expect(list.body[0]).toMatchObject({ email: 'piotr@firma.pl', status: 'expired' });
  });
});
