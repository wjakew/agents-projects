import {
  events,
  mobileDevices,
  principals,
  projectMembers,
  recoveryCodes,
  savedFilters,
  sessions,
  tasks,
  users,
} from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp, totpNow } from './helpers';
import { allowSameCode, Phone, PHONE_PW as PW } from './phone';

/** Usunięcie własnego konta przez anonimizację (ADR-027). */

let t: TestApp;
let admin: string;
let piotrId: string;
let piotr: string;
let appKey: string;

const as = (cookie: string) => (m: 'get' | 'post' | 'patch' | 'delete', p: string, b?: object) =>
  t.http()[m](`/api/v1${p}`).set('Cookie', cookie).send(b);

beforeAll(async () => {
  t = await startApp({ DEMO_ACCOUNTS: 'true' });
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  admin = await t.login('anna@firma.pl', PW);
  piotrId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  piotr = await t.login('piotr@firma.pl', PW);
  appKey = (await as(admin)('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
});

const del = (cookie: string, body: object) => as(cookie)('post', '/auth/account/delete', body);

describe('usuwanie własnego konta', () => {
  it('wymaga hasła i kodu TOTP; złe dane nic nie zmieniają', async () => {
    const noCode = await del(piotr, { password: PW }).expect(400);
    expect(noCode.body.errors).toEqual([
      { path: 'code', message: 'Podaj kod z aplikacji uwierzytelniającej' },
    ]);
    const badPw = await del(piotr, { password: 'zle-haslo', code: totpNow() }).expect(400);
    expect(badPw.body.errors[0].path).toBe('password');
    await allowSameCode(t, 'piotr@firma.pl');
    await del(piotr, { password: PW, code: totpNow(undefined, 5) }).expect(400);
    await as(piotr)('get', '/auth/me').expect(200);
  });

  it('anonimizuje konto, kończy sesje i zostawia treści podpisane „Usunięty użytkownik”', async () => {
    await as(piotr)('post', '/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    const task = await as(piotr)('post', '/tasks', { title: 'Zadanie Piotra', projectKey: 'WEB' }).expect(
      201,
    );
    expect(
      await t.db.select().from(projectMembers).where(eq(projectMembers.principalId, piotrId)),
    ).toHaveLength(1);
    const phone = new Phone(t, appKey);
    await phone.login('piotr@firma.pl');

    await allowSameCode(t, 'piotr@firma.pl');
    await del(piotr, { password: PW, code: totpNow() }).expect(204);

    const [u] = await t.db.select().from(users).where(eq(users.id, piotrId));
    expect(u).toMatchObject({
      email: `usuniete-${piotrId}@usuniete.invalid`,
      status: 'disabled',
      totpSecretEnc: null,
      totpEnabledAt: null,
    });
    expect(u?.deletedAt).toBeInstanceOf(Date);
    const [p] = await t.db.select().from(principals).where(eq(principals.id, piotrId));
    expect(p?.displayName).toBe('Usunięty użytkownik');
    for (const table of [sessions, mobileDevices, recoveryCodes]) {
      expect(await t.db.select().from(table).where(eq(table.userId, piotrId))).toHaveLength(0);
    }
    expect(await t.db.select().from(savedFilters).where(eq(savedFilters.ownerId, piotrId))).toHaveLength(0);
    expect(
      await t.db.select().from(projectMembers).where(eq(projectMembers.principalId, piotrId)),
    ).toHaveLength(0);
    const [row] = await t.db.select().from(tasks).where(eq(tasks.id, task.body.id));
    expect(row?.createdBy).toBe(piotrId);
    const shown = await as(admin)('get', `/tasks/${task.body.key}`);
    expect(JSON.stringify(shown.body)).toContain('Usunięty użytkownik');

    await as(piotr)('get', '/auth/me').expect(401);
    await phone.req('get', '/auth/me').expect(401);
    const login = await t.http().post('/api/v1/auth/login').send({ email: 'piotr@firma.pl', password: PW });
    expect(login.status).toBe(401);
    const list = (await as(admin)('get', '/users').expect(200)).body as { id: string }[];
    expect(list.map((x) => x.id)).not.toContain(piotrId);
    await as(admin)('patch', `/users/${piotrId}`, { status: 'active' }).expect(404);

    const [e] = await t.db.select().from(events).where(eq(events.type, 'user.deleted'));
    expect(e).toMatchObject({ actorId: piotrId, objectId: piotrId });
    expect(JSON.stringify(e?.data)).not.toContain('piotr@firma.pl');

    // Ten sam adres można zaprosić ponownie jako nowe konto.
    await as(admin)('post', '/users', {
      email: 'piotr@firma.pl',
      name: 'Piotr Kowal',
      role: 'member',
    }).expect(201);
  });

  it('kod zapasowy też potwierdza usunięcie', async () => {
    await allowSameCode(t, 'piotr@firma.pl');
    const r = await as(piotr)('post', '/auth/totp/recovery-codes', { code: totpNow() }).expect(200);
    const codes = r.body.codes as string[];
    await del(piotr, { password: PW, recoveryCode: codes[0] }).expect(204);
  });

  it('ostatni administrator nie usunie konta', async () => {
    await allowSameCode(t, 'anna@firma.pl');
    const r = await del(admin, { password: PW, code: totpNow() }).expect(409);
    expect(r.body.detail).toContain('jedynym administratorem');
    await as(admin)('get', '/auth/me').expect(200);
  });

  it('z aplikacji: wymaga DPoP; konto pokazowe potwierdza samym hasłem', async () => {
    await as(admin)('patch', `/users/${piotrId}`, { demo: true }).expect(200);
    const phone = new Phone(t, appKey);
    await phone.login('piotr@firma.pl');
    await phone.req('post', '/auth/account/delete', { body: { password: PW } }).expect(401);
    await phone.req('post', '/auth/account/delete', { body: { password: PW }, dpop: true }).expect(204);
    await phone.req('get', '/auth/me', { dpop: true }).expect(401);
  });
});
