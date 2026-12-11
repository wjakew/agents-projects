import { events } from '@ap/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let memberId: string;
let viewer: string;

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

const api = (cookie: string) => ({
  get: (p: string) => t.http().get(`/api/v1${p}`).set('Cookie', cookie),
  post: (p: string, b?: object) => t.http().post(`/api/v1${p}`).set('Cookie', cookie).send(b),
  patch: (p: string, b: object) => t.http().patch(`/api/v1${p}`).set('Cookie', cookie).send(b),
  del: (p: string) => t.http().delete(`/api/v1${p}`).set('Cookie', cookie),
});

describe('projekty', () => {
  it('tworzy projekt z liderem i członkami, liczy statystyki', async () => {
    const res = await api(member)
      .post('/projects', { key: 'web', name: 'Strona www 2.0', description: '# Cel' })
      .expect(201);
    expect(res.body).toMatchObject({
      key: 'WEB',
      name: 'Strona www 2.0',
      status: 'active',
      lead: { id: memberId },
    });
    expect(res.body.members.map((m: { id: string }) => m.id)).toEqual([memberId]);
    await api(member).post('/tasks', { title: 'A', projectKey: 'WEB' }).expect(201);
    await api(member).post('/tasks', { title: 'B', projectKey: 'WEB', status: 'done' }).expect(201);
    await api(member).post('/notes', { title: 'N', projectKey: 'WEB' }).expect(201);
    const one = await api(viewer).get('/projects/web').expect(200);
    expect(one.body.stats).toEqual({ tasks: 2, done: 1, notes: 1, files: 0 });
  });

  it('odrzuca zajęty i nieprawidłowy klucz', async () => {
    await api(admin).post('/projects', { key: 'OPS', name: 'Infra' }).expect(201);
    await api(admin).post('/projects', { key: 'ops', name: 'Inne' }).expect(409);
    const bad = await api(admin).post('/projects', { key: '1X', name: 'Zły' }).expect(400);
    expect(bad.body.errors[0].path).toBe('key');
  });

  it('Viewer tylko czyta', async () => {
    await api(viewer).post('/projects', { key: 'MKT', name: 'Kampania' }).expect(403);
    await api(admin).post('/projects', { key: 'MKT', name: 'Kampania' }).expect(201);
    await api(viewer).get('/projects').expect(200);
    await api(viewer).patch('/projects/MKT', { name: 'X' }).expect(403);
  });

  it('zmienia lidera i członków, archiwizuje', async () => {
    await api(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    const res = await api(member)
      .patch('/projects/WEB', { leadId: memberId, memberIds: [adminId] })
      .expect(200);
    expect(res.body.lead.id).toBe(memberId);
    expect(res.body.members).toHaveLength(2);
    await api(admin).patch('/projects/WEB', { status: 'archived' }).expect(200);
    await api(member).post('/tasks', { title: 'Nowe', projectKey: 'WEB' }).expect(409);
    expect((await api(admin).get('/projects?status=archived')).body).toHaveLength(1);
  });
});

describe('zadania', () => {
  beforeEach(async () => {
    await api(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
  });

  it('numeruje zadania w projekcie i bez projektu', async () => {
    const a = await api(member).post('/tasks', { title: 'Pierwsze', projectKey: 'WEB' }).expect(201);
    const b = await api(member).post('/tasks', { title: 'Drugie', projectKey: 'web' }).expect(201);
    const c = await api(member).post('/tasks', { title: 'Odnowić domenę' }).expect(201);
    expect([a.body.key, b.body.key, c.body.key]).toEqual(['WEB-1', 'WEB-2', 'T-1']);
    expect(c.body).toMatchObject({
      project: null,
      assignee: null,
      status: 'todo',
      createdBy: { id: memberId },
    });
  });

  it('filtruje po projekcie, osobie, statusie i tekście', async () => {
    await api(member)
      .post('/tasks', { title: 'Makieta strony', projectKey: 'WEB', assigneeId: memberId })
      .expect(201);
    await api(member).post('/tasks', { title: 'Faktury', status: 'done' }).expect(201);
    await api(member).post('/tasks', { title: 'Backup 100%' }).expect(201);
    const keys = async (q: string) =>
      (await api(member).get(`/tasks${q}`).expect(200)).body.map((x: { key: string }) => x.key).sort();
    expect(await keys('?project=WEB')).toEqual(['WEB-1']);
    expect(await keys('?project=none')).toEqual(['T-1', 'T-2']);
    expect(await keys('?assignee=me')).toEqual(['WEB-1']);
    expect(await keys('?assignee=none')).toEqual(['T-1', 'T-2']);
    expect(await keys('?status=done')).toEqual(['T-1']);
    expect(await keys('?q=makieta')).toEqual(['WEB-1']);
    expect(await keys('?q=100%25')).toEqual(['T-2']);
    expect(await keys('?q=web-1')).toEqual(['WEB-1']);
    await api(member).get('/tasks?project=NOPE').expect(404);
    await api(member).get('/tasks?assignee=xyz').expect(400);
  });

  it('zmienia status i osobę, zapisuje zdarzenia z różnicą', async () => {
    await api(member).post('/tasks', { title: 'Zadanie', projectKey: 'WEB' }).expect(201);
    const res = await api(member)
      .patch('/tasks/web-1', { status: 'in_progress', assigneeId: adminId, dueDate: '2026-12-20' })
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'in_progress',
      assignee: { id: adminId },
      dueDate: '2026-12-20',
      updatedBy: { id: memberId },
    });
    await api(member).patch('/tasks/WEB-1', { assigneeId: null }).expect(200);
    await api(member)
      .patch('/tasks/WEB-1', { assigneeId: '00000000-0000-7000-8000-000000000000' })
      .expect(400);
    const types = (await t.db.select().from(events)).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(['task.created', 'task.status_changed', 'task.assigned']));
  });

  it('przesuwa kartę na tablicy przez pozycję', async () => {
    for (const title of ['A', 'B', 'C'])
      await api(member).post('/tasks', { title, projectKey: 'WEB' }).expect(201);
    const board = (await api(member).get('/tasks?project=WEB')).body;
    // C między A i B
    await api(member)
      .patch('/tasks/WEB-3', { position: (board[0].position + board[1].position) / 2 })
      .expect(200);
    const after = (await api(member).get('/tasks?project=WEB')).body.map((x: { title: string }) => x.title);
    expect(after).toEqual(['A', 'C', 'B']);
  });

  it('kosz: usuwa autor lub lider, przywraca, ukrywa zadania usuniętego projektu', async () => {
    await api(admin).post('/tasks', { title: 'Admina', projectKey: 'WEB' }).expect(201);
    await api(member).del('/tasks/WEB-1').expect(403);
    await api(viewer).del('/tasks/WEB-1').expect(403);
    await api(admin).del('/tasks/WEB-1').expect(204);
    await api(member).get('/tasks/WEB-1').expect(404);
    const trash = (await api(member).get('/trash').expect(200)).body;
    expect(trash[0]).toMatchObject({
      type: 'task',
      key: 'WEB-1',
      title: 'Admina',
      deletedBy: { id: adminId },
    });
    await api(admin).post(`/trash/task/${trash[0].id}/restore`).expect(204);
    await api(member).get('/tasks/WEB-1').expect(200);

    await api(admin).del('/projects/WEB').expect(204);
    expect((await api(member).get('/tasks')).body).toHaveLength(0);
    await api(member).get('/tasks/WEB-1').expect(404);
  });
});

describe('notatki', () => {
  it('tworzy, edytuje, przypina i wyszukuje notatki z projektem i bez', async () => {
    await api(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    const a = await api(member)
      .post('/notes', {
        title: 'Spotkanie',
        body: '## Ustalenia\n- termin **15 stycznia**',
        projectKey: 'WEB',
      })
      .expect(201);
    expect(a.body).toMatchObject({ key: 'N-1', project: { key: 'WEB' }, pinned: false });
    await api(member).post('/notes', { title: 'Luźna notatka' }).expect(201);
    await api(member).patch('/notes/N-2', { pinned: true, body: 'Treść' }).expect(200);
    const list = (await api(viewer).get('/notes').expect(200)).body;
    expect(list.map((n: { key: string }) => n.key)).toEqual(['N-2', 'N-1']);
    expect(list[1].excerpt).toBe('Ustalenia termin 15 stycznia');
    expect((await api(viewer).get('/notes?project=none')).body).toHaveLength(1);
    await api(member)
      .patch('/notes/N-2', { body: '> Kontakt: e-mail\n- [ ] hosting\n- [x] _domena_ `ok`\n1. krok' })
      .expect(200);
    expect((await api(viewer).get('/notes?project=none')).body[0].excerpt).toBe(
      'Kontakt: e-mail hosting domena ok krok',
    );
    expect((await api(viewer).get('/notes?q=stycznia')).body[0].key).toBe('N-1');
    await api(member)
      .patch('/notes/N-2', { body: '| Kraj | Stolica |\n| --- | :---: |\n| PL | Warszawa |' })
      .expect(200);
    expect((await api(viewer).get('/notes?project=none')).body[0].excerpt).toBe('Kraj Stolica PL Warszawa');
    await api(viewer).patch('/notes/N-1', { title: 'X' }).expect(403);
  });
});

describe('przenoszenie notatek', () => {
  it('przenosi między projektami i poza projekt, z kontrolą uprawnień', async () => {
    await api(member).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await api(member).post('/projects', { key: 'OPS', name: 'Infra' }).expect(201);
    await api(member).post('/notes', { title: 'Plan', projectKey: 'WEB' }).expect(201);
    const moved = await api(member).patch('/notes/N-1', { projectKey: 'ops' }).expect(200);
    expect(moved.body).toMatchObject({ key: 'N-1', project: { key: 'OPS' } });
    expect((await api(viewer).get('/notes?project=OPS')).body.map((n: { key: string }) => n.key)).toEqual([
      'N-1',
    ]);
    expect((await api(viewer).get('/notes?project=WEB')).body).toHaveLength(0);
    const evs = await t.db.select().from(events);
    expect(evs.find((e) => e.type === 'note.updated')?.data).toMatchObject({ projectKey: ['WEB', 'OPS'] });
    // Ten sam projekt: bez zmian i bez zdarzenia o przeniesieniu.
    await api(member).patch('/notes/N-1', { projectKey: 'OPS', title: 'Plan 2' }).expect(200);
    const last = (await t.db.select().from(events)).filter((e) => e.type === 'note.updated').at(-1);
    expect(last?.data).not.toHaveProperty('projectKey');
    expect((await api(member).patch('/notes/N-1', { projectKey: null }).expect(200)).body.project).toBeNull();
    await api(viewer).patch('/notes/N-1', { projectKey: 'WEB' }).expect(403);
    await api(member).patch('/notes/N-1', { projectKey: 'NOPE' }).expect(404);
    await api(admin).patch('/projects/WEB', { status: 'archived' }).expect(200);
    await api(member).patch('/notes/N-1', { projectKey: 'WEB' }).expect(409);
  });
});

describe('załączniki', () => {
  beforeEach(async () => {
    await api(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await api(member).post('/tasks', { title: 'Z plikiem', projectKey: 'WEB' }).expect(201);
  });

  const upload = (
    cookie: string,
    ownerType: string,
    ownerKey: string,
    name: string,
    data: Buffer,
    type: string,
  ) =>
    t
      .http()
      .post('/api/v1/attachments')
      .set('Cookie', cookie)
      .field('ownerType', ownerType)
      .field('ownerKey', ownerKey)
      .attach('file', data, { filename: name, contentType: type });

  it('dodaje zdjęcie do zadania, serwuje je inline i liczy pliki', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const res = await upload(member, 'task', 'WEB-1', 'zrzut ekranu ąę.png', png, 'image/png').expect(201);
    expect(res.body).toMatchObject({ fileName: 'zrzut ekranu ąę.png', isImage: true, size: png.length });
    const task = (await api(viewer).get('/tasks/WEB-1')).body;
    expect(task.attachmentCount).toBe(1);
    expect(task.attachments[0].id).toBe(res.body.id);
    const file = await t.http().get(res.body.url).set('Cookie', viewer).buffer(true).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-disposition']).toContain(
      "filename*=UTF-8''zrzut%20ekranu%20%C4%85%C4%99.png",
    );
    expect(Buffer.compare(file.body, png)).toBe(0);
  });

  it('pliki inne niż obrazy są tylko do pobrania, ścieżka w nazwie jest usuwana', async () => {
    const res = await upload(
      member,
      'project',
      'WEB',
      '../../etc/x.svg',
      Buffer.from('<svg onload=alert(1)>'),
      'image/svg+xml',
    ).expect(201);
    expect(res.body).toMatchObject({ fileName: 'x.svg', isImage: false });
    const file = await t.http().get(res.body.url).set('Cookie', member).expect(200);
    expect(file.headers['content-type']).toBe('application/octet-stream');
    expect(file.headers['content-disposition']).toMatch(/^attachment;/);
    expect((await api(member).get('/projects/WEB/attachments')).body).toHaveLength(1);
  });

  it('wymaga zalogowania, uprawnień i istniejącego właściciela', async () => {
    const data = Buffer.from('abc');
    await t.http().post('/api/v1/attachments').attach('file', data, 'a.txt').expect(401);
    await upload(viewer, 'task', 'WEB-1', 'a.txt', data, 'text/plain').expect(403);
    await upload(member, 'task', 'WEB-99', 'a.txt', data, 'text/plain').expect(404);
    await upload(member, 'task', 'WEB-1', 'pusty.txt', Buffer.alloc(0), 'text/plain').expect(400);
    const res = await upload(member, 'task', 'WEB-1', 'a.txt', data, 'text/plain').expect(201);
    await api(member).del(`/attachments/${res.body.id}`).expect(204);
    await t.http().get(res.body.url).set('Cookie', member).expect(404);
  });
});

describe('osoby do przypisania', () => {
  it('zwraca aktywnych użytkowników', async () => {
    await api(admin).patch(`/users/${memberId}`, { status: 'disabled' }).expect(200);
    const names = (await api(admin).get('/principals').expect(200)).body.map((p: { name: string }) => p.name);
    expect(names).toEqual(['Anna Nowak', 'Ola Wiśniewska']);
  });
});
