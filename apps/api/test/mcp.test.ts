import type { AddressInfo } from 'node:net';
import { AGENT_ALLOWED_ACTIONS, AGENT_RESOURCES, type AgentPermissions } from '@ap/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

/**
 * Dziesięć scenariuszy Hermesa (docs/hermes.md) przez prawdziwego klienta MCP
 * po Streamable HTTP, tak jak łączy się agent.
 */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let base: string;
let admin: string;
let adminId: string;
const clients: Client[] = [];

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

beforeAll(async () => {
  t = await startApp();
  await t.app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}/api/v1`;
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  admin = await t.login('anna@firma.pl', PW);
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

const http = (auth: string) => ({
  post: (p: string, b?: object) => t.http().post(`/api/v1${p}`).set('Cookie', auth).send(b),
  patch: (p: string, b: object) => t.http().patch(`/api/v1${p}`).set('Cookie', auth).send(b),
});

async function agent(body: object = {}) {
  const res = await http(admin)
    .post('/agents', {
      name: 'Hermes',
      description: 'Asystent zespołu',
      permissions: FULL,
      scope: { mode: 'all', standalone: true },
      ...body,
    })
    .expect(201);
  return res.body as { agent: { id: string }; secret: string };
}

async function connect(key: string) {
  const c = new Client({ name: 'hermes-test', version: '1.0.0' });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  );
  clients.push(c);
  return c;
}

async function call<T = Record<string, unknown>>(
  c: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const r = (await c.callTool({ name, arguments: args })) as CallToolResult;
  if (r.isError) throw new Error((r.content[0] as { text: string }).text);
  return r.structuredContent as T;
}

async function callError(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await c.callTool({ name, arguments: args })) as CallToolResult;
  expect(r.isError, `${name} powinno zwrócić błąd`).toBe(true);
  return (r.content[0] as { text: string }).text;
}

async function seed() {
  await http(admin)
    .post('/projects', { key: 'WEB', name: 'Strona', description: 'Nowa strona firmy' })
    .expect(201);
  await http(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
  await http(admin).post('/tasks', { title: 'Projekt nagłówka', projectKey: 'WEB' }).expect(201);
  await http(admin).post('/tasks', { title: 'Backup bazy', projectKey: 'OPS' }).expect(201);
}

describe('Hermes przez MCP', () => {
  it('1. przedstawia się: whoami i lista narzędzi zgodna z uprawnieniami', async () => {
    const { secret } = await agent({ permissions: { tasks: ['read', 'update'], projects: ['read'] } });
    const c = await connect(secret);
    expect(c.getInstructions()).toContain('whoami');
    const me = await call(c, 'whoami');
    expect(me).toMatchObject({ kind: 'agent', name: 'Hermes', permissions: { tasks: ['read', 'update'] } });
    const tools = (await c.listTools()).tools.map((x) => x.name).sort();
    expect(tools).toEqual(
      [
        'add_comment',
        'check_permissions',
        'get_changes_since',
        'get_skill_bundle',
        'skill_version',
        'health',
        'get_project',
        'get_task',
        'list_comments',
        'list_labels',
        'list_my_proposals',
        'list_notifications',
        'list_projects',
        'mark_notifications_read',
        'my_activity',
        'search',
        'search_tasks',
        'update_task',
        'whoami',
        'list_webhooks',
        'get_webhook_deliveries',
        'create_webhook',
        'update_webhook',
        'delete_webhook',
        'test_webhook',
        'rotate_webhook_secret',
        'retry_webhook_delivery',
      ].sort(),
    );
    const upd = (await c.listTools()).tools.find((x) => x.name === 'update_task')!;
    expect(upd.inputSchema.properties).toHaveProperty('status');
  });

  it('2. poznaje projekt: list_projects, get_project i zasób ap://project/WEB', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const list = await call<{ items: { key: string }[] }>(c, 'list_projects');
    expect(list.items.map((p) => p.key).sort()).toEqual(['OPS', 'WEB']);
    const p = await call<{ project: { key: string }; tasks: { key: string }[] }>(c, 'get_project', {
      key: 'web',
    });
    expect(p.project.key).toBe('WEB');
    expect(p.tasks.map((x) => x.key)).toEqual(['WEB-1']);
    const res = await c.listResources();
    expect(res.resources.map((r) => r.uri)).toContain('ap://project/WEB');
    const r = await c.readResource({ uri: 'ap://project/WEB' });
    const text = (r.contents[0] as { text: string }).text;
    expect(text).toContain('# WEB: Strona');
    expect(text).toContain('Nowa strona firmy');
    expect(text).toContain('- WEB-1 Projekt nagłówka');
  });

  it('3. tworzy zadanie i przypisuje osobę z list_people', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const people = await call<{ items: { id: string; name: string }[] }>(c, 'list_people');
    const anna = people.items.find((x) => x.name === 'Anna Nowak')!;
    expect(anna.id).toBe(adminId);
    const task = await call(c, 'create_task', {
      title: 'Przygotować copy na stronę główną',
      projectKey: 'WEB',
      priority: 'high',
      assigneeId: anna.id,
      dueDate: '2027-01-15',
    });
    expect(task).toMatchObject({
      key: 'WEB-2',
      status: 'todo',
      priority: 'high',
      assignee: { name: 'Anna Nowak' },
      createdBy: { name: 'Hermes', kind: 'agent' },
    });
  });

  it('4. dowiaduje się o zmianie statusu zrobionej przez człowieka (get_changes_since)', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const first = await call<{ items: unknown[]; next_cursor: number }>(c, 'get_changes_since');
    await http(admin).patch('/tasks/WEB-1', { status: 'in_review' }).expect(200);
    const next = await call<{
      items: { type: string; objectKey: string; actor: { name: string } }[];
      next_cursor: number;
    }>(c, 'get_changes_since', { cursor: first.next_cursor });
    expect(next.items).toEqual([
      expect.objectContaining({
        type: 'task.status_changed',
        objectKey: 'WEB-1',
        actor: expect.objectContaining({ name: 'Anna Nowak' }),
      }),
    ]);
    expect(next.next_cursor).toBeGreaterThan(first.next_cursor);
    const empty = await call<{ items: unknown[] }>(c, 'get_changes_since', { cursor: next.next_cursor });
    expect(empty.items).toEqual([]);
  });

  it('5. przesuwa zadanie dalej (update_task) i widać to w historii', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const t1 = await call(c, 'update_task', { key: 'WEB-1', status: 'in_progress', priority: 'high' });
    expect(t1).toMatchObject({ key: 'WEB-1', status: 'in_progress', priority: 'high' });
    const t2 = await call(c, 'update_task', { key: 'WEB-1', status: 'done' });
    expect(t2).toMatchObject({ status: 'done' });
    expect(await callError(c, 'update_task', { key: 'WEB-1' })).toContain('Brak zmian do zapisania');
    expect(await callError(c, 'update_task', { key: 'WEB-1', status: 'zrobione' })).toContain('status');
  });

  it('6. szuka zadań filtrami (moje, status, tekst)', async () => {
    await seed();
    const { secret, agent: a } = await agent();
    const c = await connect(secret);
    await call(c, 'create_task', { title: 'Moje zadanie', assigneeId: a.id, status: 'in_progress' });
    const mine = await call<{ items: { key: string }[] }>(c, 'search_tasks', { assignee: 'me' });
    expect(mine.items.map((x) => x.key)).toEqual(['T-1']);
    const byStatus = await call<{ items: { key: string }[] }>(c, 'search_tasks', { status: 'todo' });
    expect(byStatus.items.map((x) => x.key).sort()).toEqual(['OPS-1', 'WEB-1']);
    const byText = await call<{ items: { key: string }[] }>(c, 'search_tasks', { q: 'backup' });
    expect(byText.items.map((x) => x.key)).toEqual(['OPS-1']);
  });

  it('7. prowadzi notatki: add_note, update_note, search_notes, get_note', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const n = await call<{ key: string }>(c, 'add_note', {
      title: 'Ustalenia ze spotkania',
      body: '## Decyzje\n- termin: styczeń',
      projectKey: 'WEB',
    });
    await call(c, 'update_note', { key: n.key, body: '## Decyzje\n- termin: luty', pinned: true });
    const found = await call<{ items: { key: string; pinned: boolean }[] }>(c, 'search_notes', { q: 'luty' });
    expect(found.items).toEqual([expect.objectContaining({ key: n.key, pinned: true })]);
    const full = await call<{ body: string }>(c, 'get_note', { key: n.key });
    expect(full.body).toContain('termin: luty');
  });

  it('8. dołącza plik do zadania (attach_file)', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const content = '# Raport\nWszystko działa.';
    const a = await call(c, 'attach_file', {
      ownerType: 'task',
      ownerKey: 'WEB-1',
      fileName: 'raport.md',
      mimeType: 'text/markdown',
      contentBase64: Buffer.from(content).toString('base64'),
    });
    expect(a).toMatchObject({
      fileName: 'raport.md',
      mime: 'text/markdown',
      size: Buffer.byteLength(content),
    });
    const task = await call<{ attachments: { fileName: string }[] }>(c, 'get_task', { key: 'WEB-1' });
    expect(task.attachments.map((x) => x.fileName)).toEqual(['raport.md']);
  });

  it('9. granice: obiekty spoza zakresu nie istnieją, brak uprawnienia = brak narzędzia', async () => {
    await seed();
    const c = await connect(
      (
        await agent({
          permissions: { tasks: ['read', 'create', 'update'], projects: ['read'] },
          scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
        })
      ).secret,
    );
    expect(await callError(c, 'get_task', { key: 'OPS-1' })).toContain('Błąd 404');
    expect(await callError(c, 'get_project', { key: 'OPS' })).toContain('Błąd 404');
    expect(await callError(c, 'create_task', { title: 'Poza', projectKey: 'OPS' })).toMatch(/Błąd 40[34]/);
    const unknown = (await c.callTool({
      name: 'delete_task',
      arguments: { key: 'WEB-1' },
    })) as CallToolResult;
    expect(unknown.isError).toBe(true);
    const list = await call<{ items: { key: string }[] }>(c, 'search_tasks', {});
    expect(list.items.map((x) => x.key)).toEqual(['WEB-1']);
    const usage = await t
      .http()
      .get(
        `/api/v1/agents/${(await t.http().get('/api/v1/agents').set('Cookie', admin)).body[0].id}/usage?days=1`,
      )
      .set('Cookie', admin);
    expect(usage.body.recentErrors.some((e: { path: string }) => e.path === 'tools/get_task')).toBe(true);
  });

  it('10. sprząta: przenosi zadanie do kosza, a człowiek może je przywrócić', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    expect(await call(c, 'delete_task', { key: 'WEB-1' })).toEqual({ deleted: 'WEB-1' });
    expect(await callError(c, 'get_task', { key: 'WEB-1' })).toContain('Błąd 404');
    const trash = await t.http().get('/api/v1/trash').set('Cookie', admin).expect(200);
    expect(JSON.stringify(trash.body)).toContain('WEB-1');
  });
});

describe('Hermes przez MCP: współpraca (faza 5)', () => {
  it('odpowiada na @wzmiankę: powiadomienie, komentarz, przeczytane', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    await http(admin).post('/tasks/WEB-1/comments', { body: '@Hermes przygotuj changelog' }).expect(201);
    const inbox = await call<{ items: { id: string; type: string; objectKey: string }[]; unread: number }>(
      c,
      'list_notifications',
    );
    expect(inbox.unread).toBe(1);
    expect(inbox.items[0]).toMatchObject({ type: 'mention', objectKey: 'WEB-1' });
    const comments = await call<{ items: { body: string }[] }>(c, 'list_comments', { key: 'web-1' });
    expect(comments.items[0]!.body).toContain('changelog');
    const reply = await call(c, 'add_comment', { key: 'WEB-1', body: 'Gotowe, @Anna Nowak zerknij.' });
    expect(reply).toMatchObject({ author: { name: 'Hermes' }, mentions: [{ name: 'Anna Nowak' }] });
    expect(await call(c, 'mark_notifications_read', { all: true })).toEqual({ unread: 0 });
    const found = await call<{ items: { key: string }[] }>(c, 'search', { q: 'nagłówka' });
    expect(found.items.map((x) => x.key)).toEqual(['WEB-1']);
    await call(c, 'update_task', { key: 'WEB-1', labels: ['release'], dueDate: '2026-12-20' });
    const labels = await call<{ items: { name: string; tasks: number }[] }>(c, 'list_labels');
    expect(labels.items).toEqual([expect.objectContaining({ name: 'release', tasks: 1 })]);
  });

  it('w trybie draft zapis zwraca propozycję, a decyzja przychodzi w powiadomieniach', async () => {
    await seed();
    const c = await connect((await agent({ mode: 'draft' })).secret);
    expect(c.getInstructions()).toContain('draft');
    expect(await call(c, 'whoami')).toMatchObject({ mode: 'draft' });
    const r = await call<{ proposed: boolean; changeRequest: { id: string; status: string } }>(
      c,
      'update_task',
      { key: 'WEB-1', status: 'done' },
    );
    expect(r).toMatchObject({ proposed: true, changeRequest: { status: 'pending' } });
    const del = await call<{ proposed: boolean }>(c, 'delete_task', { key: 'WEB-1' });
    expect(del.proposed).toBe(true);
    const task = await t.http().get('/api/v1/tasks/WEB-1').set('Cookie', admin).expect(200);
    expect(task.body.status).toBe('todo');
    await http(admin).post(`/proposals/${r.changeRequest.id}/accept`).expect(200);
    const inbox = await call<{ items: { type: string; title: string }[] }>(c, 'list_notifications');
    expect(inbox.items[0]).toMatchObject({ type: 'proposal_decided' });
    expect(inbox.items[0]!.title).toContain('Zaakceptowano');
    const mine = await call<{ items: { status: string }[] }>(c, 'list_my_proposals', { status: 'all' });
    expect(mine.items.map((x) => x.status).sort()).toEqual(['accepted', 'pending']);
    const after = await t.http().get('/api/v1/tasks/WEB-1').set('Cookie', admin).expect(200);
    expect(after.body.status).toBe('done');
  });
});

describe('Hermes przez MCP: diagramy', () => {
  const ARCH = `flowchart LR
  user((Klient)) -->|HTTPS| web(Next.js)
  web --> api[API NestJS]
  subgraph data [Dane]
    api --> pg[(Postgres)]
    api --> redis[(Redis)]
  end
  %% task: api WEB-1`;

  it('rysuje diagram architektury z Mermaid, czyta go i dopisuje węzły operacjami', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    const tools = (await c.listTools()).tools.map((x) => x.name);
    expect(tools).toEqual(
      expect.arrayContaining([
        'list_diagrams',
        'get_diagram',
        'create_diagram',
        'edit_diagram',
        'delete_diagram',
      ]),
    );
    const made = await call(c, 'create_diagram', { title: 'Architektura', projectKey: 'web', mermaid: ARCH });
    expect(made).toMatchObject({ key: 'D-1', version: 1, nodes: 6, edges: 4, warnings: [] });
    expect(made).not.toHaveProperty('doc');

    const got = await call<{ mermaid: string; version: number; refs: object }>(c, 'get_diagram', {
      key: 'd-1',
    });
    expect(got.mermaid).toContain('api --> pg');
    expect(got.mermaid).toContain('%% task: api WEB-1');
    expect(got.refs).toEqual({ 'WEB-1': { type: 'task', title: 'Projekt nagłówka', status: 'todo' } });
    const json = await call<{ doc: { nodes: { x: number }[] } }>(c, 'get_diagram', {
      key: 'D-1',
      format: 'json',
    });
    expect(json.doc.nodes.every((n) => typeof n.x === 'number')).toBe(true);

    const edited = await call(c, 'edit_diagram', {
      key: 'D-1',
      baseVersion: got.version,
      ops: [
        { op: 'add_node', id: 'worker', label: 'Worker BullMQ', parent: 'data', near: 'redis' },
        { op: 'add_edge', from: 'redis', to: 'worker', style: 'dashed' },
      ],
      title: 'Architektura 1.0',
    });
    expect(edited).toMatchObject({
      version: 2,
      title: 'Architektura 1.0',
      changes: { nodes: { added: ['worker'] }, edges: { added: ['e5'] } },
    });
    expect((await call<unknown[]>(c, 'list_diagrams', { q: 'worker' })).items).toHaveLength(1);
    expect(await call(c, 'search', { q: 'bullmq' })).toMatchObject({
      items: [{ type: 'diagram', key: 'D-1' }],
    });
    const changes = await call<{ items: { type: string }[] }>(c, 'get_changes_since', {
      types: ['diagram.updated'],
    });
    expect(changes.items.length).toBe(2);
  });

  it('nieaktualna wersja, błędna operacja i Mermaid bez baseVersion dają czytelne błędy', async () => {
    await seed();
    const c = await connect((await agent()).secret);
    await call(c, 'create_diagram', { title: 'Architektura', projectKey: 'WEB', mermaid: ARCH });
    // Człowiek zmienia diagram w międzyczasie.
    await http(admin)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'remove_node', id: 'redis' }] })
      .expect(200);
    expect(
      await callError(c, 'edit_diagram', {
        key: 'D-1',
        baseVersion: 1,
        ops: [{ op: 'remove_node', id: 'pg' }],
      }),
    ).toBe('Błąd 409: Diagram zmienił się od wersji 1 (aktualna: 2). Pobierz go ponownie i powtórz zmianę.');
    expect(
      await callError(c, 'edit_diagram', {
        key: 'D-1',
        ops: [
          { op: 'remove_node', id: 'pg' },
          { op: 'add_edge', from: 'api', to: 'redis' },
        ],
      }),
    ).toBe('Błąd 422: Operacja 2 (add_edge): Nie ma węzła „redis”');
    expect(await callError(c, 'edit_diagram', { key: 'D-1', mermaid: 'graph LR\n a-->b' })).toContain(
      'baseVersion',
    );
    expect(await callError(c, 'edit_diagram', { key: 'D-1', relayout: true, mermaid: 'graph LR' })).toContain(
      'jedno z',
    );
    expect(await callError(c, 'edit_diagram', { key: 'D-1' })).toContain('Brak zmian');
    // Zastąpienie całości: id zostają, nowy węzeł dochodzi.
    const r = await call(c, 'edit_diagram', {
      key: 'D-1',
      baseVersion: 2,
      mermaid: `${ARCH}\n  pg --> bk[Backup S3]`,
    });
    expect(r).toMatchObject({ version: 3, changes: { nodes: { added: ['redis', 'bk'] } } });
    const l = await call(c, 'edit_diagram', { key: 'D-1', relayout: true, direction: 'TB' });
    expect(l).toMatchObject({ version: 4, direction: 'TB' });
    expect(await call(c, 'delete_diagram', { key: 'D-1' })).toEqual({ deleted: 'D-1' });
    expect(await callError(c, 'get_diagram', { key: 'D-1' })).toBe('Błąd 404: Nie znaleziono diagramu D-1');
  });

  it('w trybie draft zmiany diagramu czekają na akceptację; bez uprawnienia nie ma narzędzi', async () => {
    await seed();
    await http(admin)
      .post('/diagrams', { title: 'Architektura', projectKey: 'WEB', mermaid: ARCH })
      .expect(201);
    const c = await connect((await agent({ mode: 'draft', ownerId: adminId })).secret);
    const p = await call<{ proposed: boolean; changeRequest: { id: string; summary: string } }>(
      c,
      'edit_diagram',
      {
        key: 'D-1',
        ops: [{ op: 'add_node', label: 'CDN', near: 'web' }],
      },
    );
    expect(p.proposed).toBe(true);
    expect(p.changeRequest.summary).toBe('Zmiana D-1: dodanie węzła');
    await http(admin).post(`/proposals/${p.changeRequest.id}/accept`).expect(200);
    const got = await call<{ mermaid: string; version: number }>(c, 'get_diagram', { key: 'D-1' });
    expect(got.version).toBe(2);
    expect(got.mermaid).toContain('n1["CDN"]');

    const reader = await connect(
      (await agent({ name: 'Czytelnik', permissions: { ...FULL, diagrams: ['read'] } })).secret,
    );
    const names = (await reader.listTools()).tools.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['list_diagrams', 'get_diagram']));
    expect(names).not.toContain('edit_diagram');
    expect(names).not.toContain('create_diagram');
  });
});

describe('endpoint MCP', () => {
  it('wymaga klucza agenta, przyjmuje tylko POST', async () => {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const accept = 'application/json, text/event-stream';
    await t.http().post('/api/v1/mcp').set('Accept', accept).send(body).expect(401);
    await t.http().post('/api/v1/mcp').set('Cookie', admin).set('Accept', accept).send(body).expect(403);
    const { secret } = await agent();
    const r = await t.http().get('/api/v1/mcp').set('Authorization', `Bearer ${secret}`).expect(405);
    expect(r.headers['content-type']).toContain('application/problem+json');
    await t
      .http()
      .post('/api/v1/mcp')
      .set('Authorization', 'Bearer ap_live_zly')
      .set('Accept', accept)
      .send(body)
      .expect(401);
  });
});

describe('Hermes aktywnie uczestniczy (my_activity)', () => {
  it('widzi wzmiankę i przypisanie, odpowiada i czyści skrzynkę', async () => {
    await seed();
    const h = await agent();
    const c = await connect(h.secret);
    expect(c.getInstructions()).toContain('my_activity');
    await http(admin).patch('/tasks/WEB-1', { assigneeId: h.agent.id }).expect(200);
    await http(admin).post('/tasks/WEB-1/comments', { body: '@Hermes jak idzie?' }).expect(201);

    const a = await call<{
      mentions: { id: string; objectKey: string }[];
      tasks: { key: string }[];
      nextActions: { kind: string }[];
      nextCursor: number;
    }>(c, 'my_activity');
    expect(a.mentions.map((m) => m.objectKey)).toEqual(['WEB-1']);
    expect(a.tasks.map((x) => x.key)).toEqual(['WEB-1']);
    expect(a.nextActions[0]!.kind).toBe('reply_mention');

    await call(c, 'add_comment', { key: 'WEB-1', body: 'Dobrze, kończę.' });
    await call(c, 'mark_notifications_read', { all: true });
    const b = await call<{ mentions: unknown[]; changes: unknown[] }>(c, 'my_activity', {
      after: a.nextCursor,
      include: ['mentions', 'changes'],
    });
    expect(b.mentions).toEqual([]);
    expect(b.changes).toEqual([]);
    expect(await callError(c, 'my_activity', { include: ['foo'] })).toMatch(/Błąd|Invalid/);
  });
});

describe('webhooki przez MCP', () => {
  it('agent zakłada webhook na powiadomienia, testuje go i zmienia', async () => {
    const { secret } = await agent();
    const c = await connect(secret);
    expect(c.getInstructions()).toContain('create_webhook');
    const created = await call<{ webhook: { id: string; eventTypes: string[] }; secret: string }>(
      c,
      'create_webhook',
      { url: 'http://127.0.0.1:9/hook', eventTypes: ['notification.mention', 'task.status_changed'] },
    );
    expect(created.secret).toMatch(/^whsec_/);
    expect(created.webhook.eventTypes).toEqual(['notification.mention', 'task.status_changed']);
    const list = await call<{ items: { id: string }[] }>(c, 'list_webhooks');
    expect(list.items.map((h) => h.id)).toEqual([created.webhook.id]);
    const ping = await call<{ eventType: string }>(c, 'test_webhook', { id: created.webhook.id });
    expect(ping.eventType).toBe('ping');
    const upd = await call<{ active: boolean; description: string }>(c, 'update_webhook', {
      id: created.webhook.id,
      active: false,
      description: 'Hermes',
    });
    expect(upd).toMatchObject({ active: false, description: 'Hermes' });
    expect(await callError(c, 'update_webhook', { id: created.webhook.id })).toMatch(/Brak zmian/);
    expect(await callError(c, 'create_webhook', { url: 'ftp://x' })).toMatch(/Podaj adres http/);
    expect(await callError(c, 'create_webhook', { url: 'https://x.pl', eventTypes: ['foo'] })).toMatch(
      /Nieznany typ/,
    );
    const del = await call<{ deleted: boolean }>(c, 'delete_webhook', { id: created.webhook.id });
    expect(del.deleted).toBe(true);
    expect((await call<{ items: unknown[] }>(c, 'list_webhooks')).items).toEqual([]);
  });

  it('bez zgody administratora agent widzi tylko narzędzia odczytu webhooków', async () => {
    const { secret, agent: a } = await agent({ selfWebhooks: false });
    const c = await connect(secret);
    const names = (await c.listTools()).tools.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['list_webhooks', 'get_webhook_deliveries']));
    expect(names).not.toContain('create_webhook');
    expect(names).not.toContain('delete_webhook');
    // Administrator zakłada webhook za agenta; agent go widzi.
    await http(admin).post('/webhooks', { agentId: a.id, url: 'http://127.0.0.1:9/hook' }).expect(201);
    expect((await call<{ items: unknown[] }>(c, 'list_webhooks')).items).toHaveLength(1);
    const perms = await call<{ webhooks: unknown; capabilities: { id: string; allowed: boolean }[] }>(
      c,
      'check_permissions',
    );
    expect(perms.webhooks).toEqual({ selfManaged: false, max: 10, used: 1, inactive: 0 });
    expect(perms.capabilities.find((x) => x.id === 'mcp-webhooks')?.allowed).toBe(false);
    expect(perms.capabilities.find((x) => x.id === 'mcp-webhooks-read')?.allowed).toBe(true);
  });
});

describe('czat przez MCP (ADR-028)', () => {
  it('agent czyta kanały, pisze z odnośnikiem, odpowiada w wątku i reaguje', async () => {
    await seed();
    const { secret } = await agent();
    const c = await connect(secret);
    const channels = await call<{ items: { slug: string; kind: string }[] }>(c, 'list_chat_channels');
    expect(channels.items.map((x) => x.slug)).toEqual(['tablica', 'ogolny']);
    const root = await call<{ id: string; source: string; refs: { key: string; title: string }[] }>(
      c,
      'post_chat_message',
      { body: 'Raport dla #WEB-1 gotowy, @Anna Nowak' },
    );
    expect(root).toMatchObject({ source: 'mcp', refs: [{ key: 'WEB-1', title: 'Projekt nagłówka' }] });
    await call(c, 'post_chat_message', { body: 'Szczegóły w wątku', replyTo: root.id });
    await call(c, 'react_chat_message', { messageId: root.id, reaction: 'done' });
    const thread = await call<{
      message: { replyCount: number; reactions: { code: string }[] };
      replies: unknown[];
    }>(c, 'read_chat_thread', { messageId: root.id });
    expect(thread.message).toMatchObject({ replyCount: 1, reactions: [{ code: 'done' }] });
    expect(thread.replies).toHaveLength(1);
    const read = await call<{ items: { body: string }[] }>(c, 'read_chat', { channel: 'ogolny' });
    expect(read.items.map((m) => m.body)).toEqual(['Raport dla #WEB-1 gotowy, @Anna Nowak']);
    expect(
      await callError(c, 'post_chat_message', { channel: 'ogolny', body: 'x', title: 'Tytuł' }),
    ).toContain('Tytuł mają tylko posty na Tablicy');
  });

  it('bez uprawnienia „Czat” narzędzia czatu są niewidoczne', async () => {
    const { secret } = await agent({ permissions: { ...FULL, chat: [] } });
    const tools = (await (await connect(secret)).listTools()).tools.map((x) => x.name);
    expect(tools.filter((n) => n.includes('chat'))).toEqual([]);
  });
});
