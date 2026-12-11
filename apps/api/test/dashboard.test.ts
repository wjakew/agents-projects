import { users } from '@ap/db';
import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentPermissions,
  type DashboardDto,
  type EventDto,
} from '@ap/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { groupChanges } from '../src/dashboard/dashboard.service';
import { startApp, type TestApp } from './helpers';

/** Pulpit „Mój dzień”: zadania, propozycje do decyzji, zmiany od ostatniej wizyty, projekty, agenci. */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let memberId: string;
let viewer: string;
let today: string;

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

const day = (n: number) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  memberId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  await t.createUser('ola@firma.pl', PW, 'viewer', 'Ola Wiśniewska');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
  viewer = await t.login('ola@firma.pl', PW);
  const r = await t.db.execute<{ d: string }>(sql`select to_char(current_date, 'YYYY-MM-DD') as d`);
  today = r.rows[0]!.d;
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
const dashboard = async (auth: string) => (await as(auth).get('/dashboard').expect(200)).body as DashboardDto;
async function task(auth: string, body: object) {
  const r = await as(auth).post('/tasks', body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { key: string };
}
async function agent(body: object = {}) {
  const r = await as(admin)
    .post('/agents', { name: 'Hermes', permissions: FULL, scope: { mode: 'all', standalone: true }, ...body })
    .expect(201);
  return r.body as { agent: { id: string }; secret: string };
}

describe('GET /dashboard', () => {
  it('zadania: moje niezrobione po terminie i w ciągu 7 dni oraz przeglądy w moich projektach', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona', leadId: memberId }).expect(201);
    const mine = { projectKey: 'WEB', assigneeId: memberId };
    const overdue = await task(admin, { ...mine, title: 'Zaległe', dueDate: day(-2) });
    const now = await task(admin, { ...mine, title: 'Dziś', dueDate: day(0) });
    const week = await task(admin, { ...mine, title: 'Za 6 dni', dueDate: day(6) });
    await task(admin, { ...mine, title: 'Za 7 dni', dueDate: day(7) });
    await task(admin, { ...mine, title: 'Zrobione', dueDate: day(0), status: 'done' });
    await task(admin, { ...mine, title: 'Bez terminu' });
    await task(admin, { title: 'Cudze', assigneeId: adminId, dueDate: day(0) });
    // Przegląd: cudze zadanie w projekcie, który prowadzę.
    const review = await task(admin, {
      projectKey: 'WEB',
      title: 'Do przeglądu',
      assigneeId: adminId,
      status: 'in_review',
    });

    const d = await dashboard(member);
    expect(d.today).toBe(today);
    expect(d.tasks.map((x) => x.key)).toEqual([overdue.key, now.key, week.key, review.key]);
    expect(d.days).toHaveLength(7);
    expect(d.days[0]).toEqual({ date: today, due: 1 });
    expect(d.days[6]).toEqual({ date: day(6), due: 1 });
    // Przegląd cudzego zadania nie liczy się do moich terminów.
    expect(d.days.reduce((s, x) => s + x.due, 0)).toBe(2);

    expect(d.projects).toEqual([{ key: 'WEB', name: 'Strona', total: 7, done: 1, inReview: 1, overdue: 1 }]);
    expect(d.agents).toBeNull();
  });

  it('zmiany: tylko cudze, od poprzedniej wizyty; odświeżenie w trakcie wizyty nie zeruje listy', async () => {
    await task(admin, { title: 'Od Anny' });
    await task(member, { title: 'Moje' });
    const first = await dashboard(member);
    expect(first.changes).toHaveLength(1);
    expect(first.changes[0]!.actor?.id).toBe(adminId);

    // Odświeżenie zaraz potem: ta sama wizyta, te same zmiany.
    const again = await dashboard(member);
    expect(again.since).toBe(first.since);
    expect(again.changes).toHaveLength(1);

    // Nowa wizyta po przerwie: okno zaczyna się od poprzedniego otwarcia pulpitu.
    await t.db
      .update(users)
      .set({ dashboardVisitAt: sql`now() - interval '1 hour'` })
      .where(eq(users.id, memberId));
    await t.db.execute(sql`update events set at = now() - interval '2 hours'`);
    await task(admin, { title: 'Nowe od Anny' });
    const later = await dashboard(member);
    expect(new Date(later.since).getTime()).toBeGreaterThan(new Date(first.since).getTime());
    expect(later.changes).toHaveLength(1);
    expect(later.changes[0]!.events[0]!.data.title).toBe('Nowe od Anny');
  });

  it('seria zmian agenta to jeden wpis', async () => {
    const a = await agent();
    for (const title of ['A', 'B', 'C']) await task(a.secret, { title });
    const d = await dashboard(member);
    expect(d.changes).toHaveLength(1);
    expect(d.changes[0]!.actor?.kind).toBe('agent');
    expect(d.changes[0]!.events).toHaveLength(3);
  });

  it('propozycje: tylko te, które mogę rozpatrzyć', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona', leadId: memberId }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    const draft = await agent({ mode: 'draft', ownerId: adminId });
    await as(draft.secret).post('/tasks', { title: 'W moim projekcie', projectKey: 'WEB' }).expect(202);
    await as(draft.secret).post('/tasks', { title: 'Poza moim projektem', projectKey: 'OPS' }).expect(202);

    expect((await dashboard(admin)).proposals).toHaveLength(2);
    const forLead = (await dashboard(member)).proposals;
    expect(forLead.map((p) => p.project?.key)).toEqual(['WEB']);
    expect((await dashboard(viewer)).proposals).toEqual([]);
  });

  it('wzmianki i agenci dla administratora', async () => {
    const a = await agent();
    const k = await task(admin, { title: 'Eksport' });
    await as(admin).post(`/tasks/${k.key}/comments`, { body: '@Piotr Kowal zerknij na eksport' }).expect(201);
    const m = await dashboard(member);
    expect(m.mentions).toHaveLength(1);
    expect(m.mentions[0]).toMatchObject({ type: 'mention', objectKey: k.key });

    await as(a.secret).get('/me').expect(200);
    const d = await dashboard(admin);
    expect(d.agents?.map((x) => x.agent.name)).toEqual(['Hermes']);
    expect(d.agents?.[0]?.status).toBe('active');
  });

  it('agent nie ma dostępu do pulpitu', async () => {
    const a = await agent();
    await as(a.secret).get('/dashboard').expect(403);
  });
});

describe('groupChanges', () => {
  const ev = (seq: number, actor: string, project: string | null, minAgo: number): EventDto => ({
    seq,
    type: 'task.updated',
    at: new Date(Date.UTC(2026, 11, 11, 12, 0) - minAgo * 60_000).toISOString(),
    actor: { id: actor, name: actor, avatarColor: '#000', kind: 'agent' },
    objectType: 'task',
    objectId: String(seq),
    objectKey: `WEB-${seq}`,
    project: project ? { key: project, name: project } : null,
    data: {},
  });

  it('łączy kolejne zmiany autora w projekcie w oknie 30 minut', () => {
    const g = groupChanges([
      ev(5, 'h', 'WEB', 0),
      ev(4, 'h', 'WEB', 20),
      ev(3, 'h', 'WEB', 45), // 25 min od poprzedniej: nadal ta sama seria
      ev(2, 'h', 'OPS', 46), // inny projekt
      ev(1, 'h', 'OPS', 120), // za duża przerwa
    ]);
    expect(g.map((x) => x.events.map((e) => e.seq))).toEqual([[5, 4, 3], [2], [1]]);
  });
});
