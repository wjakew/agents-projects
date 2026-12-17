import { agents, apiKeys, events, tasks } from '@ap/db';
import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentAction,
  type AgentPermissions,
  type AgentResource,
} from '@ap/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let memberId: string;

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;
const ALL = { mode: 'all', standalone: true } as const;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  memberId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
});

const as = (auth: string) => {
  const set = (r: ReturnType<ReturnType<TestApp['http']>['get']>) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => set(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => set(t.http().post(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => set(t.http().patch(`/api/v1${p}`)).send(b),
    del: (p: string) => set(t.http().delete(`/api/v1${p}`)),
  };
};

async function createAgent(
  body: Partial<{
    name: string;
    permissions: Partial<AgentPermissions>;
    scope: object;
    keyExpiresInDays: number | null;
  }> = {},
) {
  const res = await as(admin)
    .post('/agents', {
      name: 'Hermes',
      description: 'Asystent zespołu',
      permissions: FULL,
      scope: ALL,
      ...body,
    })
    .expect(201);
  return { id: res.body.agent.id as string, secret: res.body.secret as string, agent: res.body.agent };
}

describe('agenci i klucze', () => {
  it('admin tworzy agenta z kluczem pokazanym raz; w bazie jest tylko skrót', async () => {
    const { id, secret, agent } = await createAgent({
      permissions: { tasks: ['create'], users: ['read'] },
      scope: { mode: 'projects', projectKeys: [], standalone: true },
    });
    expect(secret).toMatch(/^ap_live_[\w-]{40}$/);
    expect(agent).toMatchObject({
      name: 'Hermes',
      status: 'active',
      owner: { id: adminId },
      permissions: { tasks: ['read', 'create'], projects: [], users: ['read'] },
      scope: { mode: 'projects', projects: [], standalone: true },
    });
    expect(agent.keys).toHaveLength(1);
    expect(agent.keys[0]).toMatchObject({ prefix: secret.slice(0, 12), status: 'active' });
    expect(new Date(agent.keys[0].expiresAt).getTime()).toBeGreaterThan(Date.now() + 89 * 86_400_000);
    const [k] = await t.db.select().from(apiKeys).where(eq(apiKeys.agentId, id));
    expect(k!.secretHash).not.toContain(secret.slice(8));
    expect(JSON.stringify(await t.db.select().from(events))).not.toContain(secret);
  });

  it('tylko admin zarządza agentami, agent nie ma dostępu do endpointów aplikacji', async () => {
    const { secret } = await createAgent();
    await as(member).get('/agents').expect(403);
    await as(member).post('/agents', { name: 'X', permissions: FULL, scope: ALL }).expect(403);
    const res = await as(secret).get('/agents').expect(403);
    expect(res.body.detail).toBe('Ten endpoint nie jest dostępny dla agentów');
    await as(secret).get('/users').expect(403);
    await as(secret).get('/trash').expect(403);
    await as(secret).get('/auth/me').expect(403);
    await as(secret).post('/invitations', { email: 'x@firma.pl', role: 'admin' }).expect(403);
  });

  it('odrzuca nieznany, odwołany i wygasły klucz oraz zawieszonego agenta', async () => {
    await as(`ap_live_${'x'.repeat(40)}`)
      .get('/me')
      .expect(401);
    await t.http().get('/api/v1/me').set('Authorization', 'Bearer').expect(401);
    const { id, secret, agent } = await createAgent();
    await as(secret).get('/me').expect(200);

    await as(admin).patch(`/agents/${id}`, { status: 'suspended' }).expect(200);
    await as(secret).get('/me').expect(401);
    await as(admin).patch(`/agents/${id}`, { status: 'active' }).expect(200);
    await as(secret).get('/me').expect(200);

    const second = await as(admin).post(`/agents/${id}/keys`, { name: 'CI', expiresInDays: 30 }).expect(201);
    await as(second.body.secret).get('/me').expect(200);
    await as(admin).del(`/agents/${id}/keys/${agent.keys[0].id}`).expect(204);
    await as(secret).get('/me').expect(401);
    await as(admin).del(`/agents/${id}/keys/${agent.keys[0].id}`).expect(404);

    await t.db
      .update(apiKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiKeys.id, second.body.key.id));
    await as(second.body.secret).get('/me').expect(401);
    const list = (await as(admin).get(`/agents/${id}`)).body.keys.map((k: { status: string }) => k.status);
    expect(list.sort()).toEqual(['expired', 'revoked']);
  });

  it('/me zwraca uprawnienia i zakres; ślad użycia zapisuje się', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    const { id, secret } = await createAgent({
      permissions: { projects: ['read'], files: ['read'] },
      scope: { mode: 'projects', projectKeys: ['web'], standalone: false },
    });
    const me = (await as(secret).get('/me').expect(200)).body;
    expect(me).toMatchObject({
      kind: 'agent',
      name: 'Hermes',
      permissions: { projects: ['read'], files: ['read'], tasks: [] },
      scope: { mode: 'projects', projects: [{ key: 'WEB', name: 'Strona' }], standalone: false },
      key: { prefix: secret.slice(0, 12) },
    });
    const [a] = await t.db.select().from(agents).where(eq(agents.id, id));
    expect(a!.lastSeenAt).not.toBeNull();
    expect((await as(member).get('/me').expect(200)).body).toMatchObject({ kind: 'user', role: 'member' });
  });

  it('walidacja: lider wymagany dla zakresu lidera, nieznany projekt, puste zmiany', async () => {
    const bad = await as(admin)
      .post('/agents', { name: 'X', permissions: FULL, scope: { mode: 'lead' } })
      .expect(400);
    expect(bad.body.errors.map((e: { path: string }) => e.path)).toContain('scope.leadId');
    await as(admin)
      .post('/agents', { name: 'X', permissions: FULL, scope: { mode: 'projects', projectKeys: ['NOPE'] } })
      .expect(400);
    await as(admin)
      .post('/agents', { name: 'X', permissions: { files: ['update'] }, scope: ALL })
      .expect(400);
    const { id } = await createAgent();
    await as(admin).patch(`/agents/${id}`, {}).expect(400);
  });
});

describe('Hermes end-to-end przez REST', () => {
  it('zakłada projekt, zadanie i notatkę; widzi tylko swój zakres', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/tasks', { title: 'Ludzkie zadanie', projectKey: 'WEB' }).expect(201);
    const { id, secret } = await createAgent({
      permissions: {
        projects: ['read', 'create', 'update'],
        tasks: ['read', 'create', 'update'],
        notes: ['read', 'create', 'update'],
        files: ['read', 'create'],
        users: ['read'],
      },
      scope: { mode: 'projects', projectKeys: [], standalone: true },
    });
    const h = as(secret);

    const p = await h
      .post('/projects', { key: 'HRM', name: 'Raporty Hermesa', description: 'Automatyczne raporty' })
      .expect(201);
    expect(p.body).toMatchObject({ key: 'HRM', lead: null });
    expect(p.body.members.map((m: { id: string }) => m.id)).toEqual([id]);

    const task = await h
      .post('/tasks', { title: 'Przygotować changelog 2.4', projectKey: 'HRM', assigneeId: memberId })
      .expect(201);
    expect(task.body).toMatchObject({
      key: 'HRM-1',
      createdBy: { id, kind: 'agent', name: 'Hermes' },
      assignee: { id: memberId },
    });
    const solo = await h.post('/tasks', { title: 'Odnowić certyfikat', assigneeId: id }).expect(201);
    expect(solo.body).toMatchObject({ key: 'T-1', assignee: { id, kind: 'agent' } });
    const note = await h
      .post('/notes', { title: 'Notatka ze spotkania', body: '- punkt', projectKey: 'HRM' })
      .expect(201);
    expect(note.body).toMatchObject({ key: 'N-1', createdBy: { kind: 'agent' } });
    await h.patch('/tasks/HRM-1', { status: 'in_progress' }).expect(200);

    // Zakres: projekt ludzi jest dla agenta niewidoczny.
    expect((await h.get('/projects').expect(200)).body.map((x: { key: string }) => x.key)).toEqual(['HRM']);
    expect((await h.get('/tasks').expect(200)).body.map((x: { key: string }) => x.key).sort()).toEqual([
      'HRM-1',
      'T-1',
    ]);
    await h.get('/projects/WEB').expect(404);
    await h.get('/tasks/WEB-1').expect(404);
    await h.get('/tasks?project=WEB').expect(404);
    await h.post('/tasks', { title: 'Wciśnięte', projectKey: 'WEB' }).expect(404);
    await h.patch('/tasks/WEB-1', { status: 'done' }).expect(404);

    // Człowiek widzi zmiany agenta z plakietką agenta w danych.
    const seen = (await as(member).get('/tasks/HRM-1').expect(200)).body;
    expect(seen).toMatchObject({ status: 'in_progress', updatedBy: { kind: 'agent', name: 'Hermes' } });
    const assignable = (await h.get('/principals').expect(200)).body.map((x: { name: string }) => x.name);
    expect(assignable).toEqual(['Anna Nowak', 'Hermes', 'Piotr Kowal']);
  });

  it('agent bez obiektów bez projektu i z jednym projektem', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Infra' }).expect(201);
    await as(admin).post('/tasks', { title: 'A', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/tasks', { title: 'B', projectKey: 'OPS' }).expect(201);
    await as(admin).post('/tasks', { title: 'C' }).expect(201);
    await as(admin).post('/notes', { title: 'Luźna' }).expect(201);
    const { secret } = await createAgent({
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    const h = as(secret);
    expect((await h.get('/tasks')).body.map((x: { key: string }) => x.key)).toEqual(['WEB-1']);
    expect((await h.get('/notes')).body).toHaveLength(0);
    await h.get('/tasks/T-1').expect(404);
    await h.get('/notes/N-1').expect(404);
    const res = await h.post('/tasks', { title: 'Bez projektu' }).expect(403);
    expect(res.body.detail).toBe('Agent nie ma dostępu do zadań bez projektu');
    await h.post('/notes', { title: 'Bez projektu' }).expect(403);
    await h.del('/projects/OPS').expect(404);
    await h.del('/tasks/WEB-1').expect(204);
  });

  it('zakres lidera: projekty danej osoby, także nowe', async () => {
    await as(member).post('/projects', { key: 'MKT', name: 'Marketing' }).expect(201);
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    const { secret } = await createAgent({ scope: { mode: 'lead', leadId: memberId, standalone: false } });
    const h = as(secret);
    expect((await h.get('/projects')).body.map((x: { key: string }) => x.key)).toEqual(['MKT']);
    const created = await h.post('/projects', { key: 'NEW', name: 'Nowy' }).expect(201);
    expect(created.body.lead.id).toBe(memberId);
    await h.post('/projects', { key: 'BAD', name: 'Zły', leadId: adminId }).expect(403);
    await h.patch('/projects/MKT', { leadId: adminId }).expect(403);
    // Gdy człowiek zmieni lidera, projekt wypada z zakresu agenta.
    await as(admin).patch('/projects/MKT', { leadId: adminId }).expect(200);
    await h.get('/projects/MKT').expect(404);
  });
});

describe('macierz uprawnień: brak uprawnienia zawsze daje 403', () => {
  type Call = (h: ReturnType<typeof as>, ctx: { fileId: string }) => Promise<{ status: number }>;
  const CALLS: Record<AgentResource, Partial<Record<AgentAction, Call>>> = {
    projects: {
      read: (h) => h.get('/projects/WEB'),
      create: (h) => h.post('/projects', { key: 'ZZZ', name: 'Nowy' }),
      update: (h) => h.patch('/projects/WEB', { name: 'Zmiana' }),
      delete: (h) => h.del('/projects/WEB'),
    },
    tasks: {
      read: (h) => h.get('/tasks'),
      create: (h) => h.post('/tasks', { title: 'Nowe', projectKey: 'WEB' }),
      update: (h) => h.patch('/tasks/WEB-1', { status: 'done' }),
      delete: (h) => h.del('/tasks/WEB-1'),
    },
    notes: {
      read: (h) => h.get('/notes/N-1'),
      create: (h) => h.post('/notes', { title: 'Nowa', projectKey: 'WEB' }),
      update: (h) => h.patch('/notes/N-1', { title: 'Zmiana' }),
      delete: (h) => h.del('/notes/N-1'),
    },
    files: {
      read: (h, c) => h.get(`/attachments/${c.fileId}/content`),
      create: (h) => h.post('/attachments', { ownerType: 'task', ownerKey: 'WEB-1' }),
      delete: (h, c) => h.del(`/attachments/${c.fileId}`),
    },
    diagrams: {
      read: (h) => h.get('/diagrams/D-1'),
      create: (h) => h.post('/diagrams', { title: 'Nowy', projectKey: 'WEB', mermaid: 'graph LR\n a-->b' }),
      update: (h) => h.post('/diagrams/D-1/ops', { ops: [{ op: 'add_node', label: 'X' }] }),
      delete: (h) => h.del('/diagrams/D-1'),
    },
    artifacts: {
      read: (h) => h.get('/artifacts/A-1'),
      create: (h) => h.post('/artifacts', { title: 'Raport', projectKey: 'WEB', html: '<p>x</p>' }),
      // Nową wersję zapisuje tylko autor: agent tworzy własny artefakt i go zmienia.
      update: async (h) => {
        const own = await h.post('/artifacts', { title: 'Mój', projectKey: 'WEB', html: '<p>1</p>' });
        return h.patch(`/artifacts/${own.body.key ?? 'A-1'}`, { html: '<p>2</p>' });
      },
      delete: (h) => h.del('/artifacts/A-1'),
    },
    users: { read: (h) => h.get('/principals') },
    chat: {
      read: (h) => h.get('/chat/channels'),
      create: (h) => h.post('/chat/channels/ogolny/messages', { body: 'Cześć' }),
      // Edytuje i usuwa autor: agent pisze własną wiadomość i ją zmienia.
      update: async (h) => {
        const own = await h.post('/chat/channels/ogolny/messages', { body: 'Moja' });
        return h.patch(`/chat/messages/${own.body.id}`, { body: 'Zmiana' });
      },
      delete: async (h) => {
        const own = await h.post('/chat/channels/ogolny/messages', { body: 'Do usunięcia' });
        return h.del(`/chat/messages/${own.body.id}`);
      },
    },
  };
  const cases = AGENT_RESOURCES.flatMap((r) => AGENT_ALLOWED_ACTIONS[r].map((a) => [r, a] as const));

  it('każda komórka macierzy ma przypadek testowy', () => {
    for (const [r, a] of cases) expect(CALLS[r][a], `${r}.${a}`).toBeTypeOf('function');
  });

  it.each(cases)('%s.%s', async (resource, action) => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/tasks', { title: 'Zadanie', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/notes', { title: 'Notatka', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/diagrams', { title: 'Diagram', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/artifacts', { title: 'Raport', projectKey: 'WEB', html: '<p>r</p>' }).expect(201);
    const file = await t
      .http()
      .post('/api/v1/attachments')
      .set('Cookie', admin)
      .field('ownerType', 'task')
      .field('ownerKey', 'WEB-1')
      .attach('file', Buffer.from('abc'), 'a.txt')
      .expect(201);
    // Brak odczytu = pusty wiersz; brak zapisu = wszystkie akcje oprócz tej jednej.
    const perms = {
      ...FULL,
      [resource]: action === 'read' ? [] : FULL[resource].filter((x) => x !== action),
    };
    const { secret } = await createAgent({ permissions: perms });
    const res = await CALLS[resource][action]!(as(secret), { fileId: file.body.id });
    expect(res.status, JSON.stringify(res)).toBe(403);
    // Ten sam wywołanie z pełnymi uprawnieniami przechodzi autoryzację.
    const full = await createAgent({ name: 'Pełny' });
    const ok = await CALLS[resource][action]!(as(full.secret), { fileId: file.body.id });
    expect(ok.status).not.toBe(403);
  });
});

describe('feed zdarzeń', () => {
  it('kursor zwraca tylko nowe zmiany z zakresu agenta, także zmiany ludzi', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Infra' }).expect(201);
    await as(admin).post('/tasks', { title: 'A', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/tasks', { title: 'B', projectKey: 'OPS' }).expect(201);
    const { secret } = await createAgent({
      permissions: { tasks: ['read', 'update'], projects: ['read'] },
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    const h = as(secret);
    const first = (await h.get('/events?after=0').expect(200)).body;
    expect(first.items.map((e: { type: string; objectKey: string }) => `${e.type} ${e.objectKey}`)).toEqual([
      'project.created WEB',
      'task.created WEB-1',
    ]);
    expect(first.items[1]).toMatchObject({
      actor: { kind: 'user', name: 'Anna Nowak' },
      project: { key: 'WEB' },
    });

    await as(member).patch('/tasks/WEB-1', { status: 'in_review' }).expect(200);
    await as(member).patch('/tasks/OPS-1', { status: 'done' }).expect(200);
    await h.patch('/tasks/WEB-1', { assigneeId: memberId }).expect(200);
    const next = (await h.get(`/events?after=${first.nextCursor}`).expect(200)).body;
    expect(next.items.map((e: { type: string }) => e.type)).toEqual(['task.status_changed', 'task.assigned']);
    expect(next.items[0].data).toMatchObject({ status: ['todo', 'in_review'], statusLabel: 'Do przeglądu' });
    expect((await h.get(`/events?after=${next.nextCursor}`)).body).toEqual({
      items: [],
      nextCursor: next.nextCursor,
    });

    const agentsOnly = (await as(admin).get('/events?actor=agents').expect(200)).body.items;
    expect(agentsOnly.map((e: { type: string }) => e.type)).toEqual(['task.assigned']);
    // Ludzie bez kursora dostają najnowsze zdarzenia (feed aktywności); agent.* nie trafia do feedu.
    const feed = (await as(member).get('/events?limit=3').expect(200)).body.items;
    expect(feed.map((e: { seq: number }) => e.seq)).toEqual(
      [...feed.map((e: { seq: number }) => e.seq)].sort((a, b) => b - a),
    );
    expect(feed.some((e: { type: string }) => e.type.startsWith('agent.'))).toBe(false);
  });

  it('agent bez odczytu czegokolwiek dostaje 403', async () => {
    const { secret } = await createAgent({ permissions: { users: ['read'] } });
    await as(secret).get('/events').expect(403);
  });
});

describe('panel agenta dla administratora', () => {
  it('historia działań: /events?actorId= zwraca tylko zmiany wybranego agenta', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    const a = await createAgent();
    const b = await createAgent({ name: 'Iris' });
    await as(a.secret).post('/tasks', { title: 'Od Hermesa', projectKey: 'WEB' }).expect(201);
    await as(b.secret).post('/tasks', { title: 'Od Iris', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/tasks', { title: 'Od Anny', projectKey: 'WEB' }).expect(201);
    const items = (await as(admin).get(`/events?actorId=${a.id}`).expect(200)).body.items;
    expect(items.map((e: { type: string; objectKey: string }) => `${e.type} ${e.objectKey}`)).toEqual([
      'task.created WEB-1',
    ]);
    await as(admin).get('/events?actorId=nie-uuid').expect(400);
  });

  it('dziennik konfiguracji: zmiany agenta, kluczy i webhooków, od najnowszej, ze stronicowaniem', async () => {
    const { id, agent } = await createAgent();
    await as(admin).patch(`/agents/${id}`, { mode: 'draft' }).expect(200);
    await as(admin).post(`/agents/${id}/keys`, { name: 'CI' }).expect(201);
    await as(admin).post('/webhooks', { agentId: id, url: 'https://example.com/hook' }).expect(201);
    const other = await createAgent({ name: 'Iris' });
    await as(admin).patch(`/agents/${other.id}`, { mode: 'draft' }).expect(200);

    const page = (await as(admin).get(`/agents/${id}/audit?limit=3`).expect(200)).body;
    expect(page.items.map((e: { type: string }) => e.type)).toEqual([
      'webhook.created',
      'agent.key_created',
      'agent.updated',
    ]);
    expect(page.items[2]).toMatchObject({ actor: { name: 'Anna Nowak' }, data: { mode: 'draft' } });
    expect(page.nextBefore).toBe(page.items[2].seq);
    const rest = (await as(admin).get(`/agents/${id}/audit?before=${page.nextBefore}`).expect(200)).body;
    expect(rest.items.map((e: { type: string }) => e.type)).toEqual(['agent.key_created', 'agent.created']);
    expect(rest.nextBefore).toBeNull();
    expect(agent.id).toBe(id);

    await as(member).get(`/agents/${id}/audit`).expect(403);
    await as(admin).get('/agents/00000000-0000-7000-8000-000000000000/audit').expect(404);
  });

  it('odwołanie wszystkich kluczy naraz: agent dostaje 401, każdy klucz w dzienniku', async () => {
    const { id, secret } = await createAgent();
    await as(admin).post(`/agents/${id}/keys`, { name: 'CI' }).expect(201);
    await as(secret).get('/me').expect(200);
    const res = await as(admin).post(`/agents/${id}/keys/revoke-all`).expect(200);
    expect(res.body).toEqual({ revoked: 2 });
    await as(secret).get('/me').expect(401);
    const keys = (await as(admin).get(`/agents/${id}`).expect(200)).body.keys;
    expect(keys.every((k: { status: string }) => k.status === 'revoked')).toBe(true);
    const audit = (await as(admin).get(`/agents/${id}/audit`).expect(200)).body.items;
    expect(audit.filter((e: { type: string }) => e.type === 'agent.key_revoked')).toHaveLength(2);
    expect((await as(admin).post(`/agents/${id}/keys/revoke-all`).expect(200)).body).toEqual({ revoked: 0 });
    await as(member).post(`/agents/${id}/keys/revoke-all`).expect(403);
  });

  it('podgląd uprawnień agenta: macierz, możliwości i sprawdzenie obiektu, także dla wstrzymanego', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Infra' }).expect(201);
    await as(admin).post('/tasks', { title: 'A', projectKey: 'OPS' }).expect(201);
    const { id } = await createAgent({
      permissions: { tasks: ['read', 'update'], projects: ['read'] },
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    const r = (await as(admin).get(`/agents/${id}/permissions?check=tasks:delete`).expect(200)).body;
    expect(r).toMatchObject({ kind: 'agent', id, name: 'Hermes', check: { allowed: false } });
    expect(r.capabilities.length).toBeGreaterThan(0);
    const scoped = (
      await as(admin).get(`/agents/${id}/permissions?check=tasks:update&object=OPS-1`).expect(200)
    ).body.check;
    expect(scoped).toMatchObject({ allowed: false, inScope: false });

    await as(admin).patch(`/agents/${id}`, { status: 'suspended' }).expect(200);
    await as(admin).get(`/agents/${id}/permissions`).expect(200);
    await as(member).get(`/agents/${id}/permissions`).expect(403);
  });

  it('użycie: błędy podzielone na 4xx i 5xx', async () => {
    const { id, secret } = await createAgent({ permissions: { tasks: ['read'] } });
    await as(secret).post('/tasks', { title: 'Nie wolno' }).expect(403);
    const u = (await as(admin).get(`/agents/${id}/usage?days=1`).expect(200)).body;
    expect(u.errorsByClass).toEqual({ client: 1, server: 0 });
    const listed = (await as(admin).get(`/agents/${id}`).expect(200)).body;
    expect(listed.calls7d).toHaveLength(7);
    expect(listed.calls7d[6]).toBe(u.calls);
    expect(listed.failedDeliveries24h).toBe(0);
  });
});

describe('Idempotency-Key', () => {
  it('ponowione żądanie zwraca tę samą odpowiedź i nie tworzy duplikatu', async () => {
    const { secret } = await createAgent();
    const send = (b: object, key = '5d1c-a91e') =>
      t
        .http()
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${secret}`)
        .set('Idempotency-Key', key)
        .send(b);
    const a = await send({ title: 'Changelog' }).expect(201);
    const b = await send({ title: 'Changelog' }).expect(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await t.db.select().from(tasks)).toHaveLength(1);
    await send({ title: 'Inne' }).expect(422);
    // Nieudane żądanie zwalnia klucz.
    await send({ title: '' }, 'k2').expect(400);
    await send({ title: 'Poprawione' }, 'k2').expect(201);
    await send({ title: 'X' }, 'klucz ze spacjami').expect(400);
    // Klucze są per aktor: człowiek może użyć tego samego.
    await as(admin).post('/tasks', { title: 'Człowiek' }).set('Idempotency-Key', '5d1c-a91e').expect(201);
    expect(await t.db.select().from(tasks)).toHaveLength(3);
  });
});

describe('dokumentacja OpenAPI', () => {
  it('jest publiczna i opisuje każdą trasę dostępną dla agentów', async () => {
    const doc = (await t.http().get('/api/v1/openapi.json').expect(200)).body;
    expect(doc.openapi).toBe('3.1.0');
    const routes = Object.entries(doc.paths).flatMap(([p, ops]) =>
      Object.keys(ops as object)
        .filter((m) => m !== 'parameters')
        .map((m) => `${m.toUpperCase()} ${p}`),
    );
    expect(routes.sort()).toEqual(
      [
        'GET /me',
        'GET /me/activity',
        'GET /me/permissions',
        'GET /me/skill',
        'GET /me/skill/version',
        'GET /me/skill/bundle',
        'GET /health/agent',
        'GET /artifacts',
        'POST /artifacts',
        'GET /artifacts/{key}',
        'PATCH /artifacts/{key}',
        'DELETE /artifacts/{key}',
        'GET /artifacts/{key}/raw',
        'GET /principals/search',
        'GET /projects',
        'POST /projects',
        'GET /projects/{key}',
        'PATCH /projects/{key}',
        'DELETE /projects/{key}',
        'GET /projects/{key}/attachments',
        'GET /tasks',
        'POST /tasks',
        'GET /tasks/{key}',
        'PATCH /tasks/{key}',
        'DELETE /tasks/{key}',
        'GET /notes',
        'POST /notes',
        'GET /notes/{key}',
        'PATCH /notes/{key}',
        'DELETE /notes/{key}',
        'GET /diagrams',
        'POST /diagrams',
        'POST /diagrams/preview',
        'GET /diagrams/{key}',
        'PATCH /diagrams/{key}',
        'DELETE /diagrams/{key}',
        'PUT /diagrams/{key}/doc',
        'POST /diagrams/{key}/ops',
        'POST /diagrams/{key}/layout',
        'GET /diagrams/{key}/revisions',
        'POST /diagrams/{key}/revisions/{id}/restore',
        'POST /attachments',
        'GET /attachments/{id}/content',
        'DELETE /attachments/{id}',
        'GET /events',
        'GET /events/heatmap',
        'GET /principals',
        'GET /stream',
        'GET /webhooks',
        'POST /webhooks',
        'GET /webhooks/{id}',
        'PATCH /webhooks/{id}',
        'DELETE /webhooks/{id}',
        'POST /webhooks/{id}/rotate-secret',
        'POST /webhooks/{id}/test',
        'GET /webhooks/{id}/deliveries',
        'POST /webhooks/{id}/deliveries/{deliveryId}/retry',
        'GET /tasks/{key}/comments',
        'POST /tasks/{key}/comments',
        'GET /notes/{key}/comments',
        'POST /notes/{key}/comments',
        'GET /diagrams/{key}/comments',
        'POST /diagrams/{key}/comments',
        'GET /projects/{key}/comments',
        'POST /projects/{key}/comments',
        'PATCH /comments/{id}',
        'DELETE /comments/{id}',
        'GET /chat/channels',
        'POST /chat/channels',
        'GET /chat/channels/{slug}',
        'PATCH /chat/channels/{slug}',
        'GET /chat/channels/{slug}/messages',
        'POST /chat/channels/{slug}/messages',
        'GET /chat/channels/{slug}/pinned',
        'POST /chat/channels/{slug}/read',
        'GET /chat/unread',
        'GET /chat/messages/{id}',
        'PATCH /chat/messages/{id}',
        'DELETE /chat/messages/{id}',
        'GET /chat/messages/{id}/replies',
        'PUT /chat/messages/{id}/reactions/{code}',
        'DELETE /chat/messages/{id}/reactions/{code}',
        'PUT /chat/messages/{id}/pin',
        'DELETE /chat/messages/{id}/pin',
        'GET /notifications',
        'POST /notifications/read',
        'GET /search',
        'GET /labels',
        'GET /tasks/{key}/revisions',
        'POST /tasks/{key}/revisions/{id}/restore',
        'GET /notes/{key}/revisions',
        'POST /notes/{key}/revisions/{id}/restore',
        'GET /projects/{key}/revisions',
        'POST /projects/{key}/revisions/{id}/restore',
        'GET /proposals',
        'GET /proposals/{id}',
        'GET /proposals/{id}/preview',
      ].sort(),
    );
    // Schematy wejścia pochodzą z walidacji Zod.
    expect(doc.components.schemas.CreateTask.required).toContain('title');
    expect(doc.components.schemas.CreateTask.properties.status.enum).toEqual([
      'todo',
      'in_progress',
      'in_review',
      'done',
    ]);
    // Każdy $ref wskazuje istniejący schemat.
    const refs = [...JSON.stringify(doc).matchAll(/"#\/components\/(\w+)\/(\w+)"/g)];
    for (const [, kind, name] of refs) expect(doc.components[kind!][name!], name).toBeDefined();
  });

  it('strona dokumentacji ma własne, wąskie CSP', async () => {
    const res = await t.http().get('/api/v1/docs').expect(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toContain('script-src https://cdn.jsdelivr.net');
    expect(res.text).toContain('data-url="/api/v1/openapi.json"');
  });

  it('każda trasa z dokumentacji wpuszcza agenta, a trasy aplikacji nie', async () => {
    const { secret } = await createAgent();
    const doc = (await t.http().get('/api/v1/openapi.json')).body;
    for (const p of Object.keys(doc.paths)) {
      const path = p.replace(
        '{key}',
        p.startsWith('/projects')
          ? 'WEB'
          : p.startsWith('/notes')
            ? 'N-1'
            : p.startsWith('/diagrams')
              ? 'D-1'
              : p.startsWith('/artifacts')
                ? 'A-1'
                : 'WEB-1',
      );
      // /stream to strumień bez końca: sprawdza go test SSE.
      if (path.includes('{id}') || path === '/stream') continue;
      const res = await as(secret).get(path);
      expect(res.body.detail, p).not.toBe('Ten endpoint nie jest dostępny dla agentów');
    }
  });
});
