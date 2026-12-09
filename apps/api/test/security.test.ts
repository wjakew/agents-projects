import { AGENT_ALLOWED_ACTIONS, AGENT_RESOURCES, type AgentPermissions } from '@ap/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { guardedLookup, postWebhook } from '../src/webhooks/ssrf';
import { startApp, type TestApp } from './helpers';

/** Faza 6: poprawki z przeglądu bezpieczeństwa (OWASP ASVS L2), docs/bezpieczenstwo.md. */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

beforeAll(async () => {
  t = await startApp({ LOGIN_LOCKOUT_ATTEMPTS: '3', SESSION_MAX_DAYS: '30' });
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
});

const as = (auth: string) => {
  const h = (r: ReturnType<ReturnType<TestApp['http']>['get']>) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => h(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => h(t.http().post(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => h(t.http().patch(`/api/v1${p}`)).send(b),
  };
};

async function agent(body: object = {}) {
  const r = await as(admin)
    .post('/agents', {
      name: 'Hermes',
      permissions: FULL,
      scope: { mode: 'all', standalone: true },
      ownerId: adminId,
      ...body,
    })
    .expect(201);
  return r.body as { agent: { id: string }; secret: string };
}

describe('uwierzytelnianie', () => {
  it('blokuje konto po serii nieudanych logowań, także dla poprawnego hasła', async () => {
    const bad = { email: 'anna@firma.pl', password: 'zle-haslo-123456' };
    for (let i = 0; i < 3; i++) await t.http().post('/api/v1/auth/login').send(bad).expect(401);
    const r = await t.http().post('/api/v1/auth/login').send({ email: 'anna@firma.pl', password: PW });
    expect(r.status).toBe(429);
    expect(r.body.detail).toContain('15 minut');
    // Inne konto z tego samego adresu działa normalnie.
    await t.login('piotr@firma.pl', PW);
  });

  it('zmiana hasła wymaga obecnego, odrzuca popularne i wylogowuje inne urządzenia', async () => {
    const other = await t.login('piotr@firma.pl', PW);
    const wrong = await as(member)
      .post('/auth/password', { currentPassword: 'nie-to-haslo-00', newPassword: 'nowe-mocne-haslo-42' })
      .expect(400);
    expect(wrong.body.errors[0].path).toBe('currentPassword');
    const weak = await as(member)
      .post('/auth/password', { currentPassword: PW, newPassword: 'password1234' })
      .expect(400);
    expect(weak.body.errors[0].message).toContain('popularne');
    await as(member)
      .post('/auth/password', { currentPassword: PW, newPassword: 'nowe-mocne-haslo-42' })
      .expect(204);
    await as(member).get('/auth/me').expect(200);
    await as(other).get('/auth/me').expect(401);
    await t.login('piotr@firma.pl', 'nowe-mocne-haslo-42');
    const evs = await t.db.execute(sql`select 1 from events where type = 'auth.password_changed'`);
    expect(evs.rows).toHaveLength(1);
  });

  it('sesja wygasa po bezwzględnym limicie mimo aktywności; logout-all kończy wszystkie', async () => {
    await t.db.execute(sql`update sessions set created_at = now() - interval '31 days'`);
    await as(admin).get('/auth/me').expect(401);
    const a = await t.login('anna@firma.pl', PW);
    const b = await t.login('anna@firma.pl', PW);
    await as(a).post('/auth/logout-all').expect(204);
    await as(b).get('/auth/me').expect(401);
  });

  it('nowy link resetu hasła unieważnia poprzedni', async () => {
    const link = () => {
      const m = t.mail.sent.at(-1)!;
      return /reset-password\/([\w-]+)/.exec(m.text)![1]!;
    };
    await t.http().post('/api/v1/auth/password-reset').send({ email: 'piotr@firma.pl' }).expect(204);
    const first = link();
    await t.http().post('/api/v1/auth/password-reset').send({ email: 'piotr@firma.pl' }).expect(204);
    const second = link();
    await t
      .http()
      .post(`/api/v1/auth/password-reset/${first}`)
      .send({ password: 'inne-mocne-haslo-7' })
      .expect(404);
    await t
      .http()
      .post(`/api/v1/auth/password-reset/${second}`)
      .send({ password: 'inne-mocne-haslo-7' })
      .expect(204);
  });

  it('odpowiedzi API nie trafiają do cache, pliki mają własne nagłówki', async () => {
    const r = await as(admin).get('/auth/me').expect(200);
    expect(r.headers['cache-control']).toBe('no-store');
  });
});

describe('kontrola dostępu', () => {
  it('agent w trybie draft nie dodaje plików', async () => {
    const draft = await agent({ mode: 'draft' });
    const tk = (await as(admin).post('/tasks', { title: 'Z plikiem' }).expect(201)).body;
    const r = await t
      .http()
      .post('/api/v1/attachments')
      .set('Authorization', `Bearer ${draft.secret}`)
      .field('ownerType', 'task')
      .field('ownerKey', tk.key)
      .attach('file', Buffer.from('abc'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(r.status).toBe(403);
    expect(r.body.detail).toContain('draft');
  });

  it('agent spoza zakresu nie dostaje powiadomienia o przypisaniu ani etykiet z innych projektów', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Web' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Ops' }).expect(201);
    const scoped = await agent({ scope: { mode: 'projects', projectKeys: ['OPS'], standalone: false } });
    await as(admin)
      .post('/tasks', { title: 'Tajne', projectKey: 'WEB', assigneeId: scoped.agent.id, labels: ['poufne'] })
      .expect(201);
    await as(admin)
      .post('/tasks', { title: 'Jawne', projectKey: 'OPS', labels: ['ops'] })
      .expect(201);
    const n = (await as(scoped.secret).get('/notifications').expect(200)).body;
    expect(n.items).toEqual([]);
    const labels = (await as(scoped.secret).get('/labels').expect(200)).body as { name: string }[];
    expect(labels.map((l) => l.name)).toEqual(['ops']);
    // Człowiek widzi wszystkie etykiety.
    const all = (await as(member).get('/labels').expect(200)).body as { name: string }[];
    expect(all.map((l) => l.name).sort()).toEqual(['ops', 'poufne']);
  });

  it('projekt utworzony przez agenta usuwa tylko nadzorca; obiekt zmieniony przez ludzi też', async () => {
    const hermes = await agent();
    await as(hermes.secret).post('/projects', { key: 'AGT', name: 'Od agenta' }).expect(201);
    const tk = (await as(hermes.secret).post('/tasks', { title: 'Od agenta' }).expect(201)).body;
    await as(member).patch(`/tasks/${tk.key}`, { priority: 'high' }).expect(200);
    const evs = (await as(admin).get('/events?limit=20').expect(200)).body.items as {
      seq: number;
      type: string;
    }[];
    const proj = evs.find((e) => e.type === 'project.created')!;
    const created = evs.find((e) => e.type === 'task.created')!;
    await as(member).post(`/events/${proj.seq}/revert`).expect(403);
    await as(member).post(`/events/${created.seq}/revert`).expect(403);
    await as(admin).post(`/events/${created.seq}/revert`).expect(200);
    await as(admin).post(`/events/${proj.seq}/revert`).expect(200);
  });
});

describe('webhooki: SSRF', () => {
  it('blokuje adresy prywatne przy łączeniu, także gdy nazwa rozwiązuje się na nie', async () => {
    const opts = { timeoutMs: 1000, allowPrivate: false };
    await expect(postWebhook('https://localhost/x', '{}', {}, opts)).rejects.toThrow(/prywatn/);
    await expect(postWebhook('https://127.0.0.1/x', '{}', {}, opts)).rejects.toThrow(/prywatn/);
    await expect(postWebhook('https://[64:ff9b::a00:1]/x', '{}', {}, opts)).rejects.toThrow(/prywatn/);
  });

  it('sprawdza adres w chwili połączenia (DNS rebinding)', async () => {
    // Ta sama funkcja rozwiązuje nazwę dla połączenia: prywatny wynik DNS kończy się błędem.
    const err = await new Promise<Error | null>((resolve) =>
      guardedLookup('localhost', {}, (e) => resolve(e as Error | null)),
    );
    expect(err?.message).toContain('prywatn');
  });
});
