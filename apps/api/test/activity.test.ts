import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentActivityDto,
  type AgentPermissions,
  type ChangeRequestDto,
  type TaskDetailDto,
} from '@ap/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

/** Skrzynka agenta: GET /me/activity (wzmianki, zadania, przeglądy, zmiany przy jego obiektach, propozycje). */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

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

const as = (auth: string) => {
  const h = (r: ReturnType<ReturnType<TestApp['http']>['get']>) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => h(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => h(t.http().post(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => h(t.http().patch(`/api/v1${p}`)).send(b),
  };
};

async function project(key: string) {
  await as(admin)
    .post('/projects', { key, name: `Projekt ${key}` })
    .expect(201);
}
async function task(auth: string, body: object): Promise<TaskDetailDto> {
  const r = await as(auth).post('/tasks', body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function agent(body: object = {}) {
  const r = await as(admin)
    .post('/agents', {
      name: 'Hermes',
      permissions: FULL,
      scope: { mode: 'all', standalone: true },
      ...body,
    })
    .expect(201);
  return r.body as { agent: { id: string }; secret: string };
}
const activity = async (auth: string, query = '') =>
  (await as(auth).get(`/me/activity${query}`).expect(200)).body as AgentActivityDto;

describe('GET /me/activity', () => {
  it('wzmianka, przypisanie i zadanie po terminie trafiają do skrzynki z następnymi krokami', async () => {
    await project('WEB');
    const hermes = await agent();
    const late = await task(admin, {
      title: 'Raport z testów',
      projectKey: 'WEB',
      assigneeId: hermes.agent.id,
      dueDate: '2020-01-01',
      priority: 'high',
    });
    const fresh = await task(admin, { title: 'Logi', projectKey: 'WEB', assigneeId: hermes.agent.id });
    await as(member).post(`/tasks/${fresh.key}/comments`, { body: '@Hermes zerkniesz na logi?' }).expect(201);

    const a = await activity(hermes.secret);
    expect(a.me).toMatchObject({ id: hermes.agent.id, kind: 'agent', mode: 'full' });
    expect(a.cursor).toBeNull();
    expect(a.mentions).toHaveLength(1);
    expect(a.mentions[0]).toMatchObject({
      type: 'mention',
      objectKey: fresh.key,
      actor: { name: 'Piotr Kowal' },
    });
    expect(a.notifications.map((n) => n.type)).toEqual(['assigned', 'assigned']);
    expect(a.tasks.map((x) => [x.key, x.overdue])).toEqual([
      [late.key, true],
      [fresh.key, false],
    ]);
    expect(a.summary).toMatchObject({
      unreadMentions: 1,
      unreadNotifications: 3,
      assignedOpen: 2,
      overdue: 1,
    });
    expect(a.nextActions.map((x) => x.kind)).toEqual([
      'reply_mention',
      'overdue_task',
      'start_task',
      'mark_read',
    ]);
    expect(a.nextActions[0]).toMatchObject({ objectKey: fresh.key, notificationId: a.mentions[0]!.id });
    // Komentarz z wzmianką przy zadaniu agenta jest też w zmianach.
    expect(a.changes.map((e) => e.type)).toContain('comment.created');

    // Odpowiedź i oznaczenie jako przeczytane: wzmianka znika, własny komentarz nie wraca jako zmiana.
    await as(hermes.secret).post(`/tasks/${fresh.key}/comments`, { body: 'Już patrzę.' }).expect(201);
    await as(hermes.secret)
      .post('/notifications/read', { ids: [a.mentions[0]!.id] })
      .expect(200);
    const b = await activity(hermes.secret, `?after=${a.nextCursor}`);
    expect(b.mentions).toEqual([]);
    expect(b.changes).toEqual([]);
    expect(b.nextActions[0]!.kind).toBe('overdue_task');
  });

  it('zmiany: cudze przy moich obiektach od kursora, bez cudzych spraw i obiektów spoza zakresu', async () => {
    await project('WEB');
    await project('OPS');
    const hermes = await agent({ scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false } });
    const mine = await task(admin, { title: 'Moje', projectKey: 'WEB', assigneeId: hermes.agent.id });
    const own = (
      await as(hermes.secret).post('/tasks', { title: 'Utworzone przez agenta', projectKey: 'WEB' })
    ).body as TaskDetailDto;
    const start = (await activity(hermes.secret)).nextCursor;

    await as(member).patch(`/tasks/${mine.key}`, { status: 'in_review' }).expect(200);
    await as(member).post(`/tasks/${own.key}/comments`, { body: 'Uwagi do opisu' }).expect(201);
    await task(admin, { title: 'Cudze', projectKey: 'WEB' });
    const ops = await task(admin, { title: 'Poza zakresem', projectKey: 'OPS', assigneeId: hermes.agent.id });
    await as(member).patch(`/tasks/${ops.key}`, { status: 'in_progress' }).expect(200);
    await as(hermes.secret).patch(`/tasks/${mine.key}`, { priority: 'high' }).expect(200);

    const a = await activity(hermes.secret, `?after=${start}`);
    expect(a.cursor).toBe(start);
    expect(a.changes.map((e) => [e.objectKey, e.type])).toEqual([
      [mine.key, 'task.status_changed'],
      [own.key, 'comment.created'],
    ]);
    expect(a.tasks.map((x) => x.key)).toEqual([mine.key]);
    expect(a.nextCursor).toBeGreaterThan(start);

    // Limit: kursor zatrzymuje się na ostatniej zwróconej zmianie.
    const page = await activity(hermes.secret, `?after=${start}&limit=1`);
    expect(page.changes).toHaveLength(1);
    expect(page.nextCursor).toBe(page.changes[0]!.seq);
    const rest = await activity(hermes.secret, `?after=${page.nextCursor}&include=changes`);
    expect(rest.changes.map((e) => e.objectKey)).toEqual([own.key]);
    expect(rest.mentions).toEqual([]);
    expect(rest.tasks).toEqual([]);

    // Przegląd: zadanie utworzone przez agenta w statusie „Do przeglądu”.
    await as(member).patch(`/tasks/${own.key}`, { status: 'in_review' }).expect(200);
    expect((await activity(hermes.secret, '?include=reviews')).reviews.map((x) => x.key)).toEqual([own.key]);
  });

  it('agent bez odczytu zadań dostaje pustą sekcję, a nieznana sekcja daje 400', async () => {
    const ro = await agent({ permissions: { notes: ['read'] } });
    await task(admin, { title: 'X', assigneeId: ro.agent.id });
    const a = await activity(ro.secret);
    expect(a.tasks).toEqual([]);
    expect(a.changes).toEqual([]);
    const bad = await as(ro.secret).get('/me/activity?include=foo').expect(400);
    expect(JSON.stringify(bad.body)).toContain('Nieznane sekcje: foo');
  });

  it('tryb draft: oczekujące propozycje i odrzucenie z powodem do przeczytania', async () => {
    const draft = await agent({ mode: 'draft', ownerId: adminId });
    const p = (await as(draft.secret).post('/tasks', { title: 'Nowe' }).expect(202)).body
      .changeRequest as ChangeRequestDto;
    let a = await activity(draft.secret);
    expect(a.proposals.pending.map((x) => x.id)).toEqual([p.id]);
    await as(admin).post(`/proposals/${p.id}/reject`, { reason: 'Nie teraz' }).expect(200);
    a = await activity(draft.secret);
    expect(a.proposals.pending).toEqual([]);
    expect(a.proposals.decided.map((x) => x.status)).toEqual(['rejected']);
    expect(a.nextActions.map((x) => x.kind)).toContain('proposal_rejected');
    await as(draft.secret).post('/notifications/read', { all: true }).expect(200);
    expect((await activity(draft.secret)).proposals.decided).toEqual([]);
  });

  it('działa dla człowieka (bez propozycji)', async () => {
    const tk = await task(admin, { title: 'Dla Piotra' });
    await as(admin).post(`/tasks/${tk.key}/comments`, { body: '@Piotr Kowal sprawdzisz?' }).expect(201);
    const a = await activity(member);
    expect(a.me).toMatchObject({ kind: 'user', mode: null });
    expect(a.mentions).toHaveLength(1);
  });
});
