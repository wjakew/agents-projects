import { apiKeys, events } from '@ap/db';
import { AGENT_ALLOWED_ACTIONS, AGENT_RESOURCES, type AgentPermissions } from '@ap/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;
const ALL = { mode: 'all', standalone: true } as const;
const HTML =
  '<!doctype html><html><body><h1>Raport</h1><script>fetch("https://evil.example")</script></body></html>';

let t: TestApp;
let admin: string;
let member: string;
let viewer: string;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  await t.createUser('ola@firma.pl', PW, 'viewer', 'Aleksandra Nowicka');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
  viewer = await t.login('ola@firma.pl', PW);
  await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
  await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
  await as(admin).post('/tasks', { title: 'Logowanie', projectKey: 'WEB' }).expect(201);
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
  body: Partial<{ name: string; permissions: Partial<AgentPermissions>; scope: object; mode: string }> = {},
) {
  const res = await as(admin)
    .post('/agents', { name: 'Hermes', permissions: FULL, scope: ALL, ...body })
    .expect(201);
  return { id: res.body.agent.id as string, secret: res.body.secret as string };
}

describe('artefakty', () => {
  it('agent tworzy artefakt z zadaniem, wszyscy ludzie go widzą, HTML jest w piaskownicy', async () => {
    const { id, secret } = await createAgent();
    const made = await as(secret)
      .post('/artifacts', {
        title: 'Raport z testów',
        description: 'Nocne testy',
        html: HTML,
        taskKey: 'web-1',
      })
      .expect(201);
    expect(made.body).toMatchObject({
      key: 'A-1',
      version: 1,
      project: { key: 'WEB' },
      task: { key: 'WEB-1', title: 'Logowanie' },
      createdBy: { id, kind: 'agent' },
      canEdit: true,
      rawUrl: '/api/v1/artifacts/A-1/raw',
    });
    expect(made.body.versions).toHaveLength(1);

    for (const who of [admin, member, viewer]) {
      const list = await as(who).get('/artifacts').expect(200);
      expect(list.body.map((a: { key: string }) => a.key)).toEqual(['A-1']);
    }
    const viewerGet = await as(viewer).get('/artifacts/a-1').expect(200);
    expect(viewerGet.body).toMatchObject({ canEdit: false, canDelete: false });

    const raw = await as(viewer).get('/artifacts/A-1/raw').expect(200);
    expect(raw.text).toBe(HTML);
    expect(raw.headers['content-type']).toContain('text/html');
    const csp = raw.headers['content-security-policy'];
    expect(csp).toContain('sandbox allow-scripts');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(raw.headers['x-frame-options']).toBe('SAMEORIGIN');

    const dl = await as(admin).get('/artifacts/A-1/raw?download=1').expect(200);
    expect(dl.headers['content-disposition']).toContain('attachment; filename="A-1-raport-z-testow-v1.html"');

    const ev = await t.db.select().from(events).where(eq(events.type, 'artifact.created'));
    expect(ev).toHaveLength(1);
    expect(ev[0]!.data).toMatchObject({ key: 'A-1', taskKey: 'WEB-1', projectKey: 'WEB' });

    const search = await as(member).get('/artifacts?q=nocne').expect(200);
    expect(search.body).toHaveLength(1);
    const byAuthor = await as(member).get(`/artifacts?author=${id}`).expect(200);
    expect(byAuthor.body).toHaveLength(1);
  });

  it('wersje: nowy HTML to nowa wersja, baseVersion chroni przed nadpisaniem, edytuje tylko autor', async () => {
    const { secret } = await createAgent();
    const other = await createAgent({ name: 'Inny' });
    await as(secret).post('/artifacts', { title: 'Plan', html: '<p>1</p>', projectKey: 'WEB' }).expect(201);
    const v2 = await as(secret).patch('/artifacts/A-1', { html: '<p>2</p>', baseVersion: 1 }).expect(200);
    expect(v2.body.version).toBe(2);
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    const conflict = await as(secret)
      .patch('/artifacts/A-1', { html: '<p>3</p>', baseVersion: 1 })
      .expect(409);
    expect(conflict.body.detail).toContain('wersję 2');
    // Ten sam HTML i brak innych zmian: nie ma czego zapisać.
    await as(secret).patch('/artifacts/A-1', { html: '<p>2</p>' }).expect(400);
    // Tytuł bez nowej wersji.
    const renamed = await as(secret).patch('/artifacts/A-1', { title: 'Plan v2' }).expect(200);
    expect(renamed.body).toMatchObject({ title: 'Plan v2', version: 2 });

    expect((await as(admin).get('/artifacts/A-1/raw?version=1').expect(200)).text).toBe('<p>1</p>');
    await as(admin).get('/artifacts/A-1/raw?version=9').expect(404);

    const notAuthor = await as(other.secret).patch('/artifacts/A-1', { html: '<p>x</p>' }).expect(403);
    expect(notAuthor.body.detail).toContain('autor');
    await as(member).patch('/artifacts/A-1', { title: 'Cudzy' }).expect(403);
    await as(admin).patch('/artifacts/A-1', { title: 'Poprawka admina' }).expect(200);
  });

  it('zakres agenta: artefakty spoza projektów agenta są niewidoczne (404), kosz i przywracanie', async () => {
    const { secret } = await createAgent({
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    await as(admin).post('/artifacts', { title: 'Ops', html: '<p>o</p>', projectKey: 'OPS' }).expect(201);
    await as(admin).post('/artifacts', { title: 'Web', html: '<p>w</p>', projectKey: 'WEB' }).expect(201);
    const list = await as(secret).get('/artifacts').expect(200);
    expect(list.body.map((a: { key: string }) => a.key)).toEqual(['A-2']);
    await as(secret).get('/artifacts/A-1').expect(404);
    await as(secret).post('/artifacts', { title: 'Bez projektu', html: '<p>x</p>' }).expect(403);
    await as(secret).post('/artifacts', { title: 'Obcy', html: '<p>x</p>', projectKey: 'OPS' }).expect(404);

    await as(member).del('/artifacts/A-2').expect(403);
    await as(admin).del('/artifacts/A-2').expect(204);
    await as(admin).get('/artifacts/A-2').expect(404);
    const trash = await as(admin).get('/trash').expect(200);
    const item = trash.body.find((x: { type: string }) => x.type === 'artifact');
    expect(item).toMatchObject({ key: 'A-2', title: 'Web' });
    await as(admin).post(`/trash/artifact/${item.id}/restore`).expect(204);
    await as(admin).get('/artifacts/A-2').expect(200);
  });

  it('agent w trybie draft zapisuje artefakty od razu; viewer nie tworzy; limit rozmiaru', async () => {
    const { secret } = await createAgent({ mode: 'draft' });
    const r = await as(secret).post('/artifacts', { title: 'Draft', html: '<p>d</p>' }).expect(201);
    expect(r.body.key).toBe('A-1');
    await as(viewer).post('/artifacts', { title: 'V', html: '<p>v</p>' }).expect(403);
    const big = 'x'.repeat(2 * 1024 * 1024 + 1);
    const tooBig = await as(admin).post('/artifacts', { title: 'Duży', html: big }).expect(400);
    expect(tooBig.body.errors[0].message).toContain('2 MB');
  });
});

describe('samosprawdzenie agenta', () => {
  it('GET /me/permissions: macierz, możliwości i sprawdzenie akcji na obiekcie', async () => {
    const { secret } = await createAgent({
      permissions: { tasks: ['read', 'update'], artifacts: ['read', 'create'] },
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    const r = await as(secret).get('/me/permissions').expect(200);
    expect(r.body).toMatchObject({
      kind: 'agent',
      name: 'Hermes',
      permissions: { tasks: ['read', 'update'], projects: [], artifacts: ['read', 'create'] },
      limits: { requestsPerMinute: expect.any(Number), writesPerMinute: expect.any(Number) },
      scope: { mode: 'projects', projects: [{ key: 'WEB' }] },
      check: null,
    });
    const caps = Object.fromEntries(
      r.body.capabilities.map((c: { id: string; allowed: boolean }) => [c.id, c.allowed]),
    );
    expect(caps).toMatchObject({
      'tasks-update': true,
      'tasks-delete': false,
      'people-search': false,
      health: true,
    });

    const ok = await as(secret).get('/me/permissions?check=tasks:update&object=web-1').expect(200);
    expect(ok.body.check).toMatchObject({ allowed: true, inScope: true });
    const noPerm = await as(secret).get('/me/permissions?check=tasks:delete').expect(200);
    expect(noPerm.body.check).toMatchObject({ allowed: false, inScope: null });
    expect(noPerm.body.check.reason).toContain('Brak uprawnienia');
    await as(admin).post('/tasks', { title: 'Backup', projectKey: 'OPS' }).expect(201);
    const out = await as(secret).get('/me/permissions?check=tasks:read&object=OPS-1').expect(200);
    expect(out.body.check).toMatchObject({ allowed: false, inScope: false });
    await as(secret).get('/me/permissions?check=foo:bar').expect(400);

    const human = await as(viewer).get('/me/permissions?check=tasks:create').expect(200);
    expect(human.body).toMatchObject({ kind: 'user', role: 'viewer', check: { allowed: false } });
  });

  it('GET /health/agent: stan usługi i ostrzeżenie o wygasającym kluczu', async () => {
    const { id, secret } = await createAgent({ mode: 'draft' });
    const r = await as(secret).get('/health/agent').expect(200);
    expect(r.body).toMatchObject({
      status: 'ok',
      checks: { database: true, redis: true },
      auth: { kind: 'agent', id, name: 'Hermes', keyPrefix: secret.slice(0, 12), mode: 'draft' },
    });
    expect(r.body.warnings.join(' ')).toContain('Tryb draft');
    await t.db
      .update(apiKeys)
      .set({ expiresAt: new Date(Date.now() + 2 * 86_400_000 + 60_000) })
      .where(eq(apiKeys.agentId, id));
    const soon = await as(secret).get('/health/agent').expect(200);
    expect(soon.body.auth.keyExpiresInDays).toBe(2);
    expect(soon.body.warnings.join(' ')).toContain('wygasa za 2 dni');
    await t.http().get('/api/v1/health/agent').expect(401);
  });

  it('GET /me/skill: markdown z uprawnieniami agenta', async () => {
    const { secret } = await createAgent({ permissions: { tasks: ['read'] } });
    const r = await as(secret).get('/me/skill').expect(200);
    expect(r.headers['content-type']).toContain('text/markdown');
    expect(r.text).toContain('name: agents-project');
    expect(r.text).toContain('Hermes');
    expect(r.text).toContain('search_tasks');
    // create_task jest tylko w tabeli niedostępnych wywołań.
    expect(r.text).toMatch(/Niedostępne wywołania[\s\S]*create_task/);
    expect(r.text.split('Niedostępne wywołania')[0]).not.toContain('create_task');
  });

  it('wersja skilla: przypięta do wersji aplikacji, zmienia się po zmianie uprawnień, pakiet bez sekretów', async () => {
    const { id, secret } = await createAgent({ permissions: { tasks: ['read'] } });
    const v = await as(secret).get('/me/skill/version').expect(200);
    expect(v.body).toMatchObject({ upToDate: false, reason: 'unknown_version', current: null });
    expect(v.body.latest).toMatch(new RegExp(`^${v.body.appVersion.replace(/\./g, '\\.')}\\+[0-9a-f]{10}$`));

    const health = await as(secret).get('/health/agent').expect(200);
    expect(health.body.skillVersion).toBe(v.body.latest);

    const bundle = await as(secret).get('/me/skill/bundle').expect(200);
    expect(bundle.body.version).toBe(v.body.latest);
    const paths = bundle.body.files.map((f: { path: string }) => f.path);
    expect(paths).toContain('agents-project/SKILL.md');
    expect(paths).not.toContain('agents-project/.env');
    expect(paths).not.toContain('agents-project/START_PROMPT.md');
    const file = (p: string) => bundle.body.files.find((f: { path: string }) => f.path === p).content;
    expect(file('agents-project/VERSION').trim()).toBe(v.body.latest);
    expect(file('agents-project/SKILL.md')).toContain(`version: "${v.body.latest}"`);
    expect(JSON.stringify(bundle.body)).not.toContain(secret);

    const same = await as(secret)
      .get(`/me/skill/version?current=${encodeURIComponent(v.body.latest)}`)
      .expect(200);
    expect(same.body).toMatchObject({ upToDate: true, reason: null });
    const older = await as(secret).get('/me/skill/version?current=0.9.0%2Babcdef0123').expect(200);
    expect(older.body).toMatchObject({ upToDate: false, reason: 'app_updated' });
    await as(secret).get('/me/skill/version?current=%3Cscript%3E').expect(400);

    await as(admin)
      .patch(`/agents/${id}`, { permissions: { tasks: ['read', 'update'] } })
      .expect(200);
    const changed = await as(secret)
      .get(`/me/skill/version?current=${encodeURIComponent(v.body.latest)}`)
      .expect(200);
    expect(changed.body).toMatchObject({ upToDate: false, reason: 'agent_changed' });
    expect(changed.body.latest).not.toBe(v.body.latest);

    await as(admin).get('/me/skill/version').expect(403);
    await as(admin).get('/me/skill/bundle').expect(403);
  });
});

describe('wyszukiwanie osób', () => {
  it('dopasowania od początku nazwy pierwsze, filtr kind, gotowa wzmianka, bez e-maili dla agentów', async () => {
    await t.createUser('jan@firma.pl', PW, 'member', 'Jan Annowski');
    const { secret } = await createAgent({ name: 'Annabot' });
    const r = await as(secret).get('/principals/search?q=ann').expect(200);
    const names = r.body.map((p: { name: string }) => p.name);
    expect(names.slice(0, 2).sort()).toEqual(['Anna Nowak', 'Annabot']);
    expect(names[2]).toBe('Jan Annowski');
    const anna = r.body.find((p: { name: string }) => p.name === 'Anna Nowak');
    expect(anna).toMatchObject({ kind: 'user', mention: '@Anna Nowak', assignable: true });
    expect(anna).not.toHaveProperty('email');
    const agentsOnly = await as(secret).get('/principals/search?q=@ann&kind=agent').expect(200);
    expect(agentsOnly.body.map((p: { name: string }) => p.name)).toEqual(['Annabot']);
    // Agent nie szuka po e-mailu; człowiek tak.
    expect((await as(secret).get('/principals/search?q=ola@firma').expect(200)).body).toEqual([]);
    expect((await as(admin).get('/principals/search?q=ola@firma').expect(200)).body).toHaveLength(1);
    const limited = await as(admin).get('/principals/search?limit=2').expect(200);
    expect(limited.body).toHaveLength(2);

    const noUsers = await createAgent({ name: 'Bez osób', permissions: { tasks: ['read'] } });
    await as(noUsers.secret).get('/principals/search?q=a').expect(403);
  });
});
