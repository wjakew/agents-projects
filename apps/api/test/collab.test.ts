import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentPermissions,
  type ChangeRequestDto,
  type CommentDto,
  type NotificationPageDto,
  type ProposedDto,
  type RevisionDto,
  type SearchResultDto,
  type TaskDetailDto,
  type TaskDto,
} from '@ap/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MaintenanceService } from '../src/worker/maintenance.service';
import { startApp, type TestApp } from './helpers';

/** Faza 5: komentarze, powiadomienia, etykiety, podzadania, wyszukiwanie, historia, propozycje. */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let memberId: string;
let viewer: string;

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
  memberId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  await t.createUser('ola@firma.pl', PW, 'viewer', 'Ola Wiśniewska');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
  viewer = await t.login('ola@firma.pl', PW);
});

const as = (auth: string) => {
  const h = (r: ReturnType<ReturnType<TestApp['http']>['get']>) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => h(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => h(t.http().post(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => h(t.http().patch(`/api/v1${p}`)).send(b),
    del: (p: string) => h(t.http().delete(`/api/v1${p}`)),
  };
};

async function project(key = 'WEB', lead?: string) {
  await as(admin)
    .post('/projects', { key, name: `Projekt ${key}`, ...(lead ? { leadId: lead } : {}) })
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
const notifications = async (auth: string) =>
  (await as(auth).get('/notifications').expect(200)).body as NotificationPageDto;

describe('komentarze i @wzmianki', () => {
  it('wzmianka powiadamia osobę i agenta, który widzi zadanie; obcy agent nic nie dostaje', async () => {
    await project('WEB');
    await project('OPS');
    const hermes = await agent();
    const scout = await as(admin)
      .post('/agents', {
        name: 'Scout',
        permissions: FULL,
        scope: { mode: 'projects', projectKeys: ['OPS'], standalone: false },
      })
      .expect(201);
    const tk = await task(admin, { title: 'Changelog', projectKey: 'WEB', assigneeId: memberId });

    const c = await as(admin)
      .post(`/tasks/${tk.key}/comments`, {
        body: 'Dzięki. @Hermes pomiń etykietę „internal”, a @Piotr Kowal sprawdzi. @Scout też?',
      })
      .expect(201);
    const dto = c.body as CommentDto;
    expect(dto.mentions.map((m) => m.name).sort()).toEqual(['Hermes', 'Piotr Kowal']);

    const forHermes = await notifications(hermes.secret);
    expect(forHermes.items).toHaveLength(1);
    expect(forHermes.items[0]).toMatchObject({ type: 'mention', objectKey: tk.key, title: 'Changelog' });
    expect((await notifications(scout.body.secret)).items).toHaveLength(0);
    // Piotr: przypisanie + wzmianka (wzmianka wygrywa nad „komentarz pod Twoim zadaniem”).
    const forPiotr = await notifications(member);
    expect(forPiotr.items.map((n) => n.type)).toEqual(['mention', 'assigned']);
    expect(forPiotr.unread).toBe(2);
    // Autor nie dostaje powiadomień o własnych zmianach.
    expect((await notifications(admin)).items).toHaveLength(0);

    // Agent odpowiada komentarzem: dostaje go autor zadania i osoba przypisana.
    await as(hermes.secret).post(`/tasks/${tk.key}/comments`, { body: 'Zrobione.' }).expect(201);
    expect((await notifications(admin)).items[0]).toMatchObject({
      type: 'comment',
      actor: { name: 'Hermes' },
    });

    const list = (await as(member).get(`/tasks/${tk.key}/comments`).expect(200)).body as CommentDto[];
    expect(list.map((x) => x.author?.name)).toEqual(['Anna Nowak', 'Hermes']);
    const detail = (await as(member).get(`/tasks/${tk.key}`).expect(200)).body as TaskDetailDto;
    expect(detail.comments).toBe(2);

    // Zdarzenie dla feedu i webhooków.
    const ev = await as(hermes.secret).get('/events?types=comment.created').expect(200);
    expect(ev.body.items[0].data).toMatchObject({ key: tk.key, mentions: expect.any(Array) });
  });

  it('uprawnienia: viewer nie komentuje, edytuje autor, usuwa autor albo admin', async () => {
    const tk = await task(admin, { title: 'Zadanie' });
    await as(viewer).post(`/tasks/${tk.key}/comments`, { body: 'hej' }).expect(403);
    await as(member).post(`/tasks/${tk.key}/comments`, { body: '' }).expect(400);
    const c = (await as(member).post(`/tasks/${tk.key}/comments`, { body: 'Pierwsza wersja' }).expect(201))
      .body as CommentDto;
    await as(admin).patch(`/comments/${c.id}`, { body: 'Cudza zmiana' }).expect(403);
    const edited = await as(member)
      .patch(`/comments/${c.id}`, { body: 'Poprawione @Anna Nowak' })
      .expect(200);
    expect(edited.body.editedAt).toBeTruthy();
    // Nowa wzmianka w edycji też powiadamia.
    expect((await notifications(admin)).items[0]).toMatchObject({ type: 'mention' });
    await as(viewer).del(`/comments/${c.id}`).expect(403);
    await as(admin).del(`/comments/${c.id}`).expect(204);
    expect((await as(member).get(`/tasks/${tk.key}/comments`).expect(200)).body).toEqual([]);
  });

  it('agent bez edycji zadań nie komentuje, a komentarz spoza zakresu „nie istnieje”', async () => {
    await project('WEB');
    await project('OPS');
    const ro = await agent({
      permissions: { ...FULL, tasks: ['read'] },
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    const web = await task(admin, { title: 'W', projectKey: 'WEB' });
    const ops = await task(admin, { title: 'O', projectKey: 'OPS' });
    await as(ro.secret).post(`/tasks/${web.key}/comments`, { body: 'x' }).expect(403);
    await as(ro.secret).get(`/tasks/${ops.key}/comments`).expect(404);
    const c = (await as(admin).post(`/tasks/${ops.key}/comments`, { body: 'x' }).expect(201)).body;
    await as(ro.secret).del(`/comments/${c.id}`).expect(404);
  });

  it('komentarze pod notatką', async () => {
    const n = await as(member).post('/notes', { title: 'Spotkanie' }).expect(201);
    await as(admin).post(`/notes/${n.body.key}/comments`, { body: 'Dopiszę akcje' }).expect(201);
    expect((await notifications(member)).items[0]).toMatchObject({ type: 'comment', objectType: 'note' });
    const note = await as(member).get(`/notes/${n.body.key}`).expect(200);
    expect(note.body.comments).toBe(1);
  });
});

describe('powiadomienia', () => {
  it('oznaczanie przeczytanych i e-mail zbiorczy tylko o nieprzeczytanych', async () => {
    const a = await task(admin, { title: 'Pierwsze', assigneeId: memberId });
    await task(admin, { title: 'Drugie', assigneeId: memberId });
    const page = await notifications(member);
    expect(page.unread).toBe(2);
    await as(member).post('/notifications/read', {}).expect(400);
    const r = await as(member)
      .post('/notifications/read', { ids: [page.items[0]!.id] })
      .expect(200);
    expect(r.body.unread).toBe(1);
    // Cudzych powiadomień nie da się oznaczyć.
    await as(admin)
      .post('/notifications/read', { ids: [page.items[1]!.id] })
      .expect(200);
    expect((await notifications(member)).unread).toBe(1);

    const maint = t.moduleRef.get(MaintenanceService);
    t.mail.sent = [];
    expect(await maint.notificationDigest(new Date(Date.now() + 60_000), 0)).toBe(1);
    expect(t.mail.sent).toHaveLength(1);
    expect(t.mail.sent[0]!.to).toBe('piotr@firma.pl');
    expect(t.mail.sent[0]!.text).toContain(`T-1 ${a.title}`);
    expect(t.mail.sent[0]!.text).not.toContain('Drugie');
    // Drugi raz nic: powiadomienie już było w e-mailu.
    expect(await maint.notificationDigest(new Date(Date.now() + 60_000), 0)).toBe(0);

    // Wyłączone e-maile.
    const me = await as(member).patch('/auth/me/preferences', { notifyEmail: false }).expect(200);
    expect(me.body.notifyEmail).toBe(false);
    await task(admin, { title: 'Trzecie', assigneeId: memberId });
    expect(await maint.notificationDigest(new Date(Date.now() + 60_000), 0)).toBe(0);
    await as(member).post('/notifications/read', { all: true }).expect(200);
    expect((await notifications(member)).unread).toBe(0);
  });
});

describe('etykiety, terminy i podzadania', () => {
  it('etykiety powstają przy użyciu, filtrują listę i trafiają do zdarzeń', async () => {
    await project('WEB');
    const a = await task(admin, { title: 'A', projectKey: 'WEB', labels: ['release', 'Bug'] });
    expect(a.labels.map((l) => l.name)).toEqual(['Bug', 'release']);
    const b = await task(admin, { title: 'B', projectKey: 'WEB', labels: ['RELEASE'] });
    expect(b.labels).toEqual([a.labels[1]]);
    const filtered = (await as(member).get('/tasks?label=release').expect(200)).body as TaskDto[];
    expect(filtered.map((x) => x.key).sort()).toEqual(['WEB-1', 'WEB-2']);
    const labels = (await as(member).get('/labels').expect(200)).body;
    expect(labels).toEqual([
      expect.objectContaining({ name: 'Bug', tasks: 1 }),
      expect.objectContaining({ name: 'release', tasks: 2 }),
    ]);
    const u = await as(member)
      .patch(`/tasks/${a.key}`, { labels: ['bug'] })
      .expect(200);
    expect(u.body.labels.map((l: { name: string }) => l.name)).toEqual(['Bug']);
    const ev = await as(member).get('/events?types=task.updated').expect(200);
    expect(ev.body.items[0].data.labels).toEqual([['Bug', 'release'], ['Bug']]);
    // Zmiana nazwy etykiety: member; usunięcie: admin.
    const bug = labels[0];
    await as(viewer).patch(`/labels/${bug.id}`, { name: 'błąd' }).expect(403);
    await as(member).patch(`/labels/${bug.id}`, { name: 'release' }).expect(409);
    await as(member).patch(`/labels/${bug.id}`, { name: 'błąd', color: 'red' }).expect(200);
    await as(member).del(`/labels/${bug.id}`).expect(403);
    await as(admin).del(`/labels/${bug.id}`).expect(204);
    expect((await as(member).get(`/tasks/${a.key}`).expect(200)).body.labels).toEqual([]);
  });

  it('terminy: po terminie i w ciągu tygodnia (bez ukończonych)', async () => {
    const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    await task(admin, { title: 'Zaległe', dueDate: day(-2) });
    await task(admin, { title: 'Zaległe, ale gotowe', dueDate: day(-2), status: 'done' });
    await task(admin, { title: 'Wkrótce', dueDate: day(3) });
    await task(admin, { title: 'Później', dueDate: day(30) });
    await task(admin, { title: 'Bez terminu' });
    const titles = async (q: string) =>
      ((await as(member).get(`/tasks?due=${q}`).expect(200)).body as TaskDto[]).map((x) => x.title);
    expect(await titles('overdue')).toEqual(['Zaległe']);
    expect(await titles('week')).toEqual(['Wkrótce']);
    expect(await titles('none')).toEqual(['Bez terminu']);
    await as(member).get('/tasks?due=jutro').expect(400);
  });

  it('podzadania: projekt rodzica, jeden poziom, postęp', async () => {
    await project('WEB');
    await project('OPS');
    const parent = await task(admin, { title: 'Wydanie 2.4', projectKey: 'WEB' });
    const s1 = await task(admin, { title: 'Changelog', parentKey: parent.key.toLowerCase() });
    expect(s1.project?.key).toBe('WEB');
    expect(s1.parent).toEqual({ key: parent.key, title: 'Wydanie 2.4' });
    await task(admin, { title: 'Tag', parentKey: parent.key, projectKey: 'WEB', status: 'done' });
    const bad = await as(admin).post('/tasks', { title: 'X', parentKey: parent.key, projectKey: 'OPS' });
    expect(bad.status).toBe(400);
    await as(admin).post('/tasks', { title: 'Wnuk', parentKey: s1.key }).expect(400);
    await as(admin).post('/tasks', { title: 'X', parentKey: 'WEB-999' }).expect(400);

    const d = (await as(member).get(`/tasks/${parent.key}`).expect(200)).body as TaskDetailDto;
    expect(d.subtasks).toEqual({ total: 2, done: 1 });
    expect(d.subtaskList.map((x) => x.title)).toEqual(['Changelog', 'Tag']);
    expect((await as(member).get(`/tasks?parent=${parent.key}`).expect(200)).body).toHaveLength(2);
    // Zadanie z podzadaniami nie zostanie podzadaniem; odpięcie działa.
    const other = await task(admin, { title: 'Inne', projectKey: 'WEB' });
    await as(member).patch(`/tasks/${parent.key}`, { parentKey: other.key }).expect(400);
    await as(member).patch(`/tasks/${s1.key}`, { parentKey: s1.key }).expect(400);
    const moved = await as(member).patch(`/tasks/${s1.key}`, { parentKey: other.key }).expect(200);
    expect(moved.body.parent.key).toBe(other.key);
    const free = await as(member).patch(`/tasks/${s1.key}`, { parentKey: null }).expect(200);
    expect(free.body.parent).toBeNull();
  });
});

describe('zapisane filtry', () => {
  it('są prywatne dla właściciela i mają unikalne nazwy', async () => {
    const f = await as(member)
      .post('/saved-filters', { name: 'Moje zaległe', query: { assignee: 'me', due: 'overdue' } })
      .expect(201);
    await as(member)
      .post('/saved-filters', { name: 'moje zaległe', query: { q: 'x' } })
      .expect(409);
    await as(member).post('/saved-filters', { name: 'Pusty', query: {} }).expect(400);
    await as(member)
      .post('/saved-filters', { name: 'Zły', query: { hack: '1' } })
      .expect(400);
    expect((await as(member).get('/saved-filters').expect(200)).body).toHaveLength(1);
    expect((await as(admin).get('/saved-filters').expect(200)).body).toHaveLength(0);
    await as(admin).del(`/saved-filters/${f.body.id}`).expect(404);
    await as(member).del(`/saved-filters/${f.body.id}`).expect(204);
    const hermes = await agent();
    await as(hermes.secret).get('/saved-filters').expect(403);
  });
});

describe('wyszukiwanie', () => {
  it('pełnotekstowo, z literówką w tytule, po kluczu i tylko w zakresie agenta', async () => {
    await project('WEB');
    await project('OPS');
    await task(admin, {
      title: 'Migracja bazy',
      projectKey: 'WEB',
      description: 'Przenieść backupy na nowy serwer',
    });
    await task(admin, { title: 'Monitoring', projectKey: 'OPS', description: 'alerty backupów' });
    await as(admin).post('/notes', { title: 'Spotkanie projektowe', body: 'Ustalono termin publikacji.' });
    const find = async (auth: string, q: string) =>
      (
        (
          await as(auth)
            .get(`/search?q=${encodeURIComponent(q)}`)
            .expect(200)
        ).body as SearchResultDto[]
      ).map((r) => `${r.type}:${r.key}`);
    expect(await find(member, 'backup')).toEqual(expect.arrayContaining(['task:WEB-1', 'task:OPS-1']));
    expect(await find(member, 'publikac')).toEqual(['note:N-1']);
    expect(await find(member, 'Migarcja')).toContain('task:WEB-1');
    expect((await find(member, 'ops-1'))[0]).toBe('task:OPS-1');
    expect(await find(member, 'projekt web')).toContain('project:WEB');
    await as(member).get('/search?q=').expect(400);

    const scoped = await agent({ scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false } });
    expect(await find(scoped.secret, 'backup')).toEqual(['task:WEB-1']);
    expect(await find(scoped.secret, 'publikac')).toEqual([]);
  });
});

describe('historia wersji', () => {
  it('zapisuje wersje opisu i przywraca wybraną', async () => {
    const tk = await task(admin, { title: 'Plan', description: 'v1' });
    await as(member).patch(`/tasks/${tk.key}`, { description: 'v2' }).expect(200);
    await as(member).patch(`/tasks/${tk.key}`, { status: 'in_progress' }).expect(200);
    await as(admin).patch(`/tasks/${tk.key}`, { title: 'Plan B', description: 'v3' }).expect(200);
    const revs = (await as(viewer).get(`/tasks/${tk.key}/revisions`).expect(200)).body as RevisionDto[];
    expect(revs.map((r) => [r.title, r.content, r.actor?.name, r.current])).toEqual([
      ['Plan B', 'v3', 'Anna Nowak', true],
      ['Plan', 'v2', 'Piotr Kowal', false],
      ['Plan', 'v1', 'Anna Nowak', false],
    ]);
    await as(viewer).post(`/tasks/${tk.key}/revisions/${revs[2]!.id}/restore`).expect(403);
    const r = await as(member).post(`/tasks/${tk.key}/revisions/${revs[2]!.id}/restore`).expect(201);
    expect(r.body).toMatchObject({ title: 'Plan', description: 'v1' });
    expect((await as(member).get(`/tasks/${tk.key}/revisions`).expect(200)).body).toHaveLength(4);
    await as(member).post(`/tasks/${tk.key}/revisions/999/restore`).expect(404);
  });

  it('obiekt sprzed historii dostaje wersję bazową przy pierwszej zmianie', async () => {
    const n = (await as(admin).post('/notes', { title: 'Stara', body: 'pierwotna' }).expect(201)).body;
    await t.db.execute(sql`delete from revisions`);
    await as(member).patch(`/notes/${n.key}`, { body: 'nowa' }).expect(200);
    const revs = (await as(member).get(`/notes/${n.key}/revisions`).expect(200)).body as RevisionDto[];
    expect(revs.map((r) => r.content)).toEqual(['nowa', 'pierwotna']);
    expect(revs[1]!.eventSeq).toBeNull();
  });
});

describe('cofanie zmian agenta', () => {
  it('przywraca pola, pomija zmienione od tamtej pory i nie pozwala cofnąć dwa razy', async () => {
    const hermes = await agent();
    const tk = await task(admin, { title: 'Raport', description: 'Opis Anny' });
    await as(hermes.secret)
      .patch(`/tasks/${tk.key}`, { status: 'in_review', description: 'Opis Hermesa', priority: 'high' })
      .expect(200);
    const [ev] = (await as(admin).get('/events?types=task.status_changed').expect(200)).body.items;
    // Człowiek zmienił priorytet w międzyczasie.
    await as(member).patch(`/tasks/${tk.key}`, { priority: 'low' }).expect(200);
    await as(viewer).post(`/events/${ev.seq}/revert`).expect(403);
    const r = await as(member).post(`/events/${ev.seq}/revert`).expect(200);
    expect(r.body.message).toContain('pominięto');
    expect(r.body.message).toContain('priorytet');
    const now = (await as(member).get(`/tasks/${tk.key}`).expect(200)).body as TaskDetailDto;
    expect([now.status, now.description, now.priority]).toEqual(['todo', 'Opis Anny', 'low']);
    await as(member).post(`/events/${ev.seq}/revert`).expect(409);
    // Zdarzenie cofnięcia wskazuje cofniętą zmianę.
    const last = (await as(admin).get('/events?limit=1').expect(200)).body.items[0];
    expect(last.data.revertOf).toBe(ev.seq);
    expect(last.actor.name).toBe('Piotr Kowal');
  });

  it('cofa przeniesienie notatki; agent z zakresem projektów nie wynosi notatek poza nie', async () => {
    await project('WEB');
    await project('OPS');
    const n = (await as(admin).post('/notes', { title: 'Plan', projectKey: 'WEB' }).expect(201)).body;
    const hermes = await agent();
    await as(hermes.secret).patch(`/notes/${n.key}`, { projectKey: 'OPS' }).expect(200);
    const [ev] = (await as(admin).get('/events?types=note.updated').expect(200)).body.items;
    await as(member).post(`/events/${ev.seq}/revert`).expect(200);
    expect((await as(member).get(`/notes/${n.key}`).expect(200)).body.project.key).toBe('WEB');
    const scoped = await agent({
      name: 'Iris',
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    await as(scoped.secret).patch(`/notes/${n.key}`, { projectKey: null }).expect(403);
    await as(scoped.secret).patch(`/notes/${n.key}`, { projectKey: 'OPS' }).expect(404);
  });

  it('utworzone przez agenta trafia do kosza, komentarz znika; zmian ludzi nie cofa się tak', async () => {
    const hermes = await agent();
    const tk = (await as(hermes.secret).post('/tasks', { title: 'Od agenta' }).expect(201)).body;
    await as(hermes.secret).post(`/tasks/${tk.key}/comments`, { body: 'Notatka agenta' }).expect(201);
    const evs = (await as(admin).get('/events?limit=10').expect(200)).body.items;
    const created = evs.find((e: { type: string }) => e.type === 'task.created');
    const commented = evs.find((e: { type: string }) => e.type === 'comment.created');
    // Komentarz agenta usuwa jego właściciel, lider projektu albo administrator (jak zwykłe usuwanie).
    await as(member).post(`/events/${commented.seq}/revert`).expect(403);
    await as(admin).post(`/events/${commented.seq}/revert`).expect(200);
    expect((await as(member).get(`/tasks/${tk.key}/comments`).expect(200)).body).toEqual([]);
    await as(member).post(`/events/${created.seq}/revert`).expect(200);
    await as(member).get(`/tasks/${tk.key}`).expect(404);

    const mine = await task(member, { title: 'Moje' });
    const [humanEv] = (await as(admin).get('/events?limit=1').expect(200)).body.items;
    expect(humanEv.data.key).toBe(mine.key);
    await as(admin).post(`/events/${humanEv.seq}/revert`).expect(400);
    await as(hermes.secret).post(`/events/${created.seq}/revert`).expect(403);
  });

  it('konflikt, gdy wszystkie pola zmieniono od tamtej pory', async () => {
    const hermes = await agent();
    const n = (await as(admin).post('/notes', { title: 'N', body: 'a' }).expect(201)).body;
    await as(hermes.secret).patch(`/notes/${n.key}`, { body: 'b' }).expect(200);
    const [ev] = (await as(admin).get('/events?limit=1').expect(200)).body.items;
    await as(member).patch(`/notes/${n.key}`, { body: 'c' }).expect(200);
    const r = await as(member).post(`/events/${ev.seq}/revert`).expect(409);
    expect(r.body.detail).toContain('treść');
  });
});

describe('tryb draft: propozycje agenta', () => {
  it('zapis agenta zwraca 202, akceptacja tworzy obiekt jako agent, odrzucenie powiadamia agenta', async () => {
    await project('WEB', memberId);
    const draft = await agent({ mode: 'draft', ownerId: adminId });
    const me = (await as(draft.secret).get('/me').expect(200)).body;
    expect(me.mode).toBe('draft');

    const r = await as(draft.secret)
      .post('/tasks', { title: 'Propozycja', projectKey: 'WEB', labels: ['ai'] })
      .set('Idempotency-Key', 'p-1')
      .expect(202);
    const p = r.body as ProposedDto;
    expect(p.proposed).toBe(true);
    expect(p.changeRequest).toMatchObject({ action: 'create', objectType: 'task', status: 'pending' });
    expect(p.changeRequest.changes).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'title', after: 'Propozycja' })]),
    );
    // Ponowienie z tym samym kluczem: ta sama propozycja, bez duplikatu.
    const again = await as(draft.secret)
      .post('/tasks', { title: 'Propozycja', projectKey: 'WEB', labels: ['ai'] })
      .set('Idempotency-Key', 'p-1')
      .expect(202);
    expect(again.body.changeRequest.id).toBe(p.changeRequest.id);
    expect((await as(admin).get('/tasks').expect(200)).body).toHaveLength(0);
    expect((await as(admin).get('/proposals').expect(200)).body).toHaveLength(1);
    expect((await notifications(admin)).items[0]).toMatchObject({ type: 'proposal' });
    expect((await as(admin).get('/proposals/count').expect(200)).body.pending).toBe(1);
    expect((await as(member).get('/proposals/count').expect(200)).body.pending).toBe(1);

    // Rozpatruje admin, właściciel albo lider projektu (Piotr); viewer nie.
    await as(viewer).post(`/proposals/${p.changeRequest.id}/accept`).expect(403);
    const acc = await as(member).post(`/proposals/${p.changeRequest.id}/accept`).expect(200);
    expect(acc.body as ChangeRequestDto).toMatchObject({ status: 'accepted', resultKey: 'WEB-1' });
    await as(admin).post(`/proposals/${p.changeRequest.id}/reject`, {}).expect(409);
    const created = (await as(admin).get('/tasks/WEB-1').expect(200)).body as TaskDetailDto;
    expect(created.createdBy?.name).toBe('Hermes');
    expect(created.labels.map((l) => l.name)).toEqual(['ai']);
    const ev = (await as(admin).get('/events?types=task.created').expect(200)).body.items[0];
    expect(ev.data).toMatchObject({ approvedBy: memberId, changeRequestId: p.changeRequest.id });

    // Zmiana: propozycja z wartościami „przed”, konflikt po zmianie człowieka, odrzucenie.
    const upd = await as(draft.secret).patch('/tasks/WEB-1', { status: 'done' }).expect(202);
    const cr = upd.body.changeRequest as ChangeRequestDto;
    expect(cr.changes).toEqual([
      { field: 'status', label: 'Status', before: 'Do zrobienia', after: 'Gotowe' },
    ]);
    expect(cr.stale).toBe(false);
    expect((await as(admin).get('/tasks/WEB-1').expect(200)).body.pendingProposals).toBe(1);
    await as(admin).patch('/tasks/WEB-1', { status: 'in_progress' }).expect(200);
    expect((await as(admin).get(`/proposals/${cr.id}`).expect(200)).body.stale).toBe(true);
    await as(admin).post(`/proposals/${cr.id}/reject`, { reason: 'Jeszcze nie' }).expect(200);
    const forAgent = await notifications(draft.secret);
    expect(forAgent.items[0]).toMatchObject({ type: 'proposal_decided', excerpt: 'Jeszcze nie' });
    const mine = (await as(draft.secret).get('/proposals?status=all').expect(200)).body as ChangeRequestDto[];
    expect(mine.map((x) => x.status).sort()).toEqual(['accepted', 'rejected']);
    await as(draft.secret).post(`/proposals/${cr.id}/accept`).expect(403);

    // Usuwanie: propozycja; plików agent w trybie draft nie usuwa.
    const del = await as(draft.secret).del('/tasks/WEB-1').expect(202);
    expect(del.body.changeRequest.action).toBe('delete');
    await as(admin).get('/tasks/WEB-1').expect(200);
  });

  it('nieudana akceptacja (agent stracił uprawnienie) kończy się statusem failed', async () => {
    const draft = await agent({ mode: 'draft' });
    const p = (await as(draft.secret).post('/notes', { title: 'Od agenta' }).expect(202)).body as ProposedDto;
    await as(admin)
      .patch(`/agents/${draft.agent.id}`, { permissions: { ...FULL, notes: ['read'] } })
      .expect(200);
    const r = await as(admin).post(`/proposals/${p.changeRequest.id}/accept`).expect(200);
    expect(r.body).toMatchObject({ status: 'failed' });
    expect(r.body.reason).toContain('Agent nie ma uprawnienia');
    expect((await as(admin).get('/notes').expect(200)).body).toHaveLength(0);
  });

  it('członek zespołu nie rozpatruje propozycji cudzego agenta poza swoim projektem', async () => {
    const draft = await agent({ mode: 'draft', ownerId: adminId });
    const p = (await as(draft.secret).post('/tasks', { title: 'X' }).expect(202)).body as ProposedDto;
    await as(member).post(`/proposals/${p.changeRequest.id}/accept`).expect(403);
    expect((await as(member).get('/proposals/count').expect(200)).body.pending).toBe(0);
    // Przełączenie agenta na pełny zapis: kolejne zmiany od razu.
    await as(admin).patch(`/agents/${draft.agent.id}`, { mode: 'full' }).expect(200);
    await as(draft.secret).post('/tasks', { title: 'Y' }).expect(201);
  });
});
