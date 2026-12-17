import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentPermissions,
  type ChatChannelDto,
  type ChatMessageDto,
  type ChatMessagePageDto,
  type EventPageDto,
  type NotificationPageDto,
} from '@ap/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

/** Czat i Tablica (ADR-028): kanały, wiadomości, wątki, reakcje, wzmianki, odnośniki, agenci. */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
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
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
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
    put: (p: string) => h(t.http().put(`/api/v1${p}`)),
    patch: (p: string, b: object) => h(t.http().patch(`/api/v1${p}`)).send(b),
    del: (p: string) => h(t.http().delete(`/api/v1${p}`)),
  };
};

async function agent(body: object = {}) {
  const r = await as(admin)
    .post('/agents', { name: 'Hermes', permissions: FULL, scope: { mode: 'all', standalone: true }, ...body })
    .expect(201);
  return r.body as { agent: { id: string }; secret: string };
}
async function say(auth: string, body: object, channel = 'ogolny'): Promise<ChatMessageDto> {
  const r = await as(auth).post(`/chat/channels/${channel}/messages`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
const page = async (auth: string, q = '', channel = 'ogolny') =>
  (await as(auth).get(`/chat/channels/${channel}/messages${q}`).expect(200)).body as ChatMessagePageDto;
const notifications = async (auth: string) =>
  (await as(auth).get('/notifications').expect(200)).body as NotificationPageDto;

describe('kanały', () => {
  it('Tablica i #ogólny istnieją od początku, Tablica pierwsza', async () => {
    const list = (await as(viewer).get('/chat/channels').expect(200)).body as ChatChannelDto[];
    expect(list.map((c) => [c.slug, c.kind])).toEqual([
      ['tablica', 'wall'],
      ['ogolny', 'channel'],
    ]);
    expect(list.every((c) => !c.canManage)).toBe(true);
  });

  it('kanał zakłada człowiek (nie Viewer, nie agent); twórca nim zarządza', async () => {
    const c = (await as(member).post('/chat/channels', { name: 'Release 2.4', topic: 'Wydanie' }).expect(201))
      .body as ChatChannelDto;
    expect(c).toMatchObject({ slug: 'release-2-4', name: 'Release 2.4', canManage: true });
    await as(member).post('/chat/channels', { name: 'release 2 4' }).expect(409);
    await as(viewer).post('/chat/channels', { name: 'Widzowie' }).expect(403);
    const { secret } = await agent();
    await as(secret).post('/chat/channels', { name: 'Boty' }).expect(403);
    await as(viewer).patch('/chat/channels/release-2-4', { topic: 'x' }).expect(403);
    await as(member).patch('/chat/channels/release-2-4', { archived: true }).expect(200);
    await as(member).post('/chat/channels/release-2-4/messages', { body: 'Hej' }).expect(409);
    const list = (await as(member).get('/chat/channels').expect(200)).body as ChatChannelDto[];
    expect(list.map((x) => x.slug)).not.toContain('release-2-4');
    await as(admin).patch('/chat/channels/tablica', { archived: true }).expect(400);
    await as(member).get('/chat/channels/nie-ma').expect(404);
    await as(member).get('/chat/channels/Zły%20adres').expect(404);
  });
});

describe('wiadomości', () => {
  it('wzmianki powiadamiają, odnośniki #KLUCZ mają aktualny tytuł i status', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Sklep' }).expect(201);
    await as(admin).post('/tasks', { title: 'Płatność BLIK', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/notes', { title: 'Decyzje' }).expect(201);
    const m = await say(admin, { body: '@Piotr Kowal zobacz #WEB-1, #N-1 i #WEB; #NOPE-9 nie ma' });
    expect(m.mentions.map((p) => p.id)).toEqual([memberId]);
    expect(m.refs).toEqual([
      {
        type: 'task',
        key: 'WEB-1',
        available: true,
        title: 'Płatność BLIK',
        status: 'todo',
        project: { key: 'WEB', name: 'Sklep' },
      },
      { type: 'note', key: 'N-1', available: true, title: 'Decyzje', status: null, project: null },
      {
        type: 'project',
        key: 'WEB',
        available: true,
        title: 'Sklep',
        status: null,
        project: { key: 'WEB', name: 'Sklep' },
      },
    ]);
    expect(m.source).toBe('web');
    const n = await notifications(member);
    expect(n.items[0]).toMatchObject({
      type: 'mention',
      objectType: 'chat_message',
      objectKey: 'ogolny',
      title: '#ogólny',
    });
    // Status czytany na bieżąco.
    await as(admin).patch('/tasks/WEB-1', { status: 'done' }).expect(200);
    expect((await page(member)).items[0]!.refs[0]!.status).toBe('done');
    // Obiekt w koszu: niedostępny, bez tytułu.
    await as(admin).del('/notes/N-1').expect(204);
    expect((await page(member)).items[0]!.refs[1]).toMatchObject({
      key: 'N-1',
      available: false,
      title: null,
    });
  });

  it('Viewer czyta, ale nie pisze i nie reaguje; tytuł tylko na Tablicy', async () => {
    const m = await say(member, { body: 'Cześć' });
    await as(viewer).get('/chat/channels/ogolny/messages').expect(200);
    await as(viewer).post('/chat/channels/ogolny/messages', { body: 'Ja też' }).expect(403);
    await as(viewer).put(`/chat/messages/${m.id}/reactions/like`).expect(403);
    await as(member).post('/chat/channels/ogolny/messages', { body: 'x', title: 'Tytuł' }).expect(400);
    await as(member).post('/chat/channels/ogolny/messages', { body: '   ' }).expect(400);
    const post = await say(member, { body: 'Release w piątek', title: 'Release 2.4' }, 'tablica');
    expect(post).toMatchObject({ title: 'Release 2.4', channel: { slug: 'tablica', kind: 'wall' } });
  });

  it('wątek: odpowiedzi, licznik, powiadomienie autora; bez zagnieżdżania', async () => {
    const root = await say(member, { body: 'Kto przejmie?' });
    const r1 = await say(admin, { body: 'Ja', parentId: root.id });
    await say(admin, { body: 'Na pewno', parentId: root.id });
    await as(admin).post('/chat/channels/ogolny/messages', { body: 'x', parentId: r1.id }).expect(400);
    await as(admin).post('/chat/channels/tablica/messages', { body: 'x', parentId: root.id }).expect(404);
    const list = await page(member);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ replyCount: 2 });
    expect(list.items[0]!.replyAuthors.map((p) => p.name)).toEqual(['Anna Nowak']);
    const replies = (await as(member).get(`/chat/messages/${root.id}/replies`).expect(200))
      .body as ChatMessageDto[];
    expect(replies.map((x) => x.body)).toEqual(['Ja', 'Na pewno']);
    expect((await notifications(member)).items.map((x) => x.type)).toEqual(['comment', 'comment']);
  });

  it('edycja tylko przez autora; usuwa autor albo administrator; ślad wątku zostaje', async () => {
    const m = await say(member, { body: 'Pierwsza' });
    await as(admin).patch(`/chat/messages/${m.id}`, { body: 'Cudza' }).expect(403);
    const edited = (await as(member).patch(`/chat/messages/${m.id}`, { body: 'Poprawiona' }).expect(200))
      .body as ChatMessageDto;
    expect(edited.editedAt).not.toBeNull();
    const lone = await say(member, { body: 'Do usunięcia' });
    await as(viewer).del(`/chat/messages/${lone.id}`).expect(403);
    await as(member).del(`/chat/messages/${lone.id}`).expect(204);
    await say(admin, { body: 'Odpowiedź', parentId: m.id });
    await as(admin).del(`/chat/messages/${m.id}`).expect(204);
    const list = await page(member);
    expect(list.items.map((x) => [x.deleted, x.body])).toEqual([[true, '']]);
    await as(member).get(`/chat/messages/${lone.id}`).expect(404);
  });

  it('reakcje: przełączanie, liczniki, moja reakcja, nieznany kod', async () => {
    const m = await say(member, { body: 'Gotowe' });
    await as(admin).put(`/chat/messages/${m.id}/reactions/like`).expect(200);
    const r = (await as(member).put(`/chat/messages/${m.id}/reactions/like`).expect(200))
      .body as ChatMessageDto;
    expect(r.reactions).toEqual([{ code: 'like', count: 2, mine: true, by: ['Anna Nowak', 'Piotr Kowal'] }]);
    await as(member).put(`/chat/messages/${m.id}/reactions/like`).expect(200);
    const off = (await as(member).del(`/chat/messages/${m.id}/reactions/like`).expect(200))
      .body as ChatMessageDto;
    expect(off.reactions).toEqual([{ code: 'like', count: 1, mine: false, by: ['Anna Nowak'] }]);
    await as(member).put(`/chat/messages/${m.id}/reactions/heart`).expect(400);
  });

  it('przypina administrator albo twórca kanału', async () => {
    const m = await say(member, { body: 'Ważne' });
    await as(member).put(`/chat/messages/${m.id}/pin`).expect(403);
    const p = (await as(admin).put(`/chat/messages/${m.id}/pin`).expect(200)).body as ChatMessageDto;
    expect(p.pinned?.by?.name).toBe('Anna Nowak');
    const pinned = (await as(viewer).get('/chat/channels/ogolny/pinned').expect(200))
      .body as ChatMessageDto[];
    expect(pinned.map((x) => x.id)).toEqual([m.id]);
    await as(member).post('/chat/channels', { name: 'Mój' }).expect(201);
    const own = await say(member, { body: 'U mnie' }, 'moj');
    await as(member).put(`/chat/messages/${own.id}/pin`).expect(200);
  });

  it('nieprzeczytane i wzmianki znikają po oznaczeniu kanału', async () => {
    await say(member, { body: 'Hej @Anna Nowak' });
    await say(member, { body: 'Druga' });
    await say(admin, { body: 'Moja się nie liczy' });
    expect((await as(admin).get('/chat/unread').expect(200)).body).toEqual({ unread: 2, mentions: 1 });
    expect((await as(admin).post('/chat/channels/ogolny/read', {}).expect(200)).body).toEqual({
      unread: 0,
      mentions: 0,
    });
    expect((await page(admin)).lastReadAt).not.toBeNull();
  });

  it('strony od najnowszych, kursor before i after', async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) ids.push((await say(member, { body: `m${i}` })).id);
    const last = await page(member, '?limit=2');
    expect(last.items.map((m) => m.body)).toEqual(['m4', 'm5']);
    expect(last.hasMore).toBe(true);
    const older = await page(member, `?limit=2&before=${last.items[0]!.id}`);
    expect(older.items.map((m) => m.body)).toEqual(['m2', 'm3']);
    const newer = await page(member, `?after=${ids[2]}`);
    expect(newer.items.map((m) => m.body)).toEqual(['m4', 'm5']);
    await as(member).get(`/chat/channels/ogolny/messages?before=${ids[0]}&after=${ids[1]}`).expect(400);
  });

  it('rozmowy nie trafiają do feedu zmian (Aktywność)', async () => {
    await say(member, { body: 'Cześć' });
    const feed = (await as(admin).get('/events').expect(200)).body as EventPageDto;
    expect(feed.items.filter((e) => e.type.startsWith('chat_'))).toEqual([]);
  });
});

describe('agenci w czacie', () => {
  it('bez uprawnienia „Czat” agent nie czyta i nie pisze', async () => {
    const { secret } = await agent({ permissions: { ...FULL, chat: [] } });
    await as(secret).get('/chat/channels').expect(403);
    await as(secret).post('/chat/channels/ogolny/messages', { body: 'x' }).expect(403);
  });

  it('agent pisze przez API, a wzmianka o nim powiadamia go tylko z odczytem czatu', async () => {
    const hermes = await agent();
    const mute = await agent({ name: 'Cichy', permissions: { ...FULL, chat: [] } });
    const m = await say(hermes.secret, { body: 'Raport gotowy @Piotr Kowal' });
    expect(m).toMatchObject({ source: 'api', author: { name: 'Hermes', kind: 'agent' } });
    await say(member, { body: '@Hermes dzięki, @Cichy też' });
    const forHermes = await notifications(hermes.secret);
    expect(forHermes.items.map((n) => n.type)).toEqual(['mention']);
    expect(mute.agent.id).toBeTruthy();
    expect((await notifications(mute.secret)).items).toEqual([]);
  });

  it('odnośnik spoza zakresu agenta jest niedostępny, a agent nie zapisze go sam', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Sklep' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    await as(admin).post('/tasks', { title: 'Tajne', projectKey: 'OPS' }).expect(201);
    const scout = await agent({
      name: 'Scout',
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    await say(member, { body: 'Zobacz #OPS-1' });
    const seen = await page(scout.secret);
    expect(seen.items[0]!.refs).toEqual([
      { type: 'task', key: 'OPS-1', available: false, title: null, status: null, project: null },
    ]);
    const own = await say(scout.secret, { body: 'A może #OPS-1?' });
    expect(own.refs).toEqual([]);
  });
});
