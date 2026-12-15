import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentPermissions,
  type EventHeatmapDto,
} from '@ap/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

/** Mapa aktywności GET /events/heatmap: zmiany dzień po dniu, z regułami widoczności feedu. */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;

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
  admin = await t.login('anna@firma.pl', PW);
});

const as = (auth: string) => {
  const h = (r: ReturnType<ReturnType<TestApp['http']>['get']>) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => h(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => h(t.http().post(`/api/v1${p}`)).send(b),
  };
};
const heatmap = async (auth: string, qs = '') =>
  (await as(auth).get(`/events/heatmap${qs}`).expect(200)).body as EventHeatmapDto;
const total = (h: EventHeatmapDto) => h.days.reduce((s, d) => s + d.count, 0);

describe('GET /events/heatmap', () => {
  it('pełne tygodnie od poniedziałku do dziś, dni bez zmian też są', async () => {
    const h = await heatmap(admin, '?weeks=4&tz=Europe/Warsaw');
    expect(new Date(`${h.from}T00:00:00Z`).getUTCDay()).toBe(1);
    expect(h.days[0]!.date).toBe(h.from);
    expect(h.days.at(-1)!.date).toBe(h.to);
    expect(h.days.length).toBeGreaterThan(21);
    expect(h.days.length).toBeLessThanOrEqual(28);
    expect(h.tz).toBe('Europe/Warsaw');
    expect(total(h)).toBe(0);
    expect(h.max).toBe(0);
  });

  it('liczy zmiany w dniach, osobno agentów, i filtruje po projekcie i autorze', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    await as(admin).post('/tasks', { projectKey: 'WEB', title: 'A' }).expect(201);
    await as(admin).post('/tasks', { projectKey: 'OPS', title: 'B' }).expect(201);
    const a = (
      await as(admin)
        .post('/agents', { name: 'Hermes', permissions: FULL, scope: { mode: 'all', standalone: true } })
        .expect(201)
    ).body as { secret: string };
    await as(a.secret).post('/tasks', { projectKey: 'WEB', title: 'C' }).expect(201);
    // Zmiana sprzed trzech dni i sprzed zakresu.
    await t.db.execute(sql`update events set at = now() - interval '3 days' where data->>'title' = 'B'`);
    await as(admin).post('/tasks', { projectKey: 'OPS', title: 'Stare' }).expect(201);
    await t.db.execute(
      sql`update events set at = now() - interval '400 days' where data->>'title' = 'Stare'`,
    );

    const all = await heatmap(admin);
    expect(all.total).toBe(total(all));
    const today = all.days.at(-1)!;
    // 2 projekty i 2 zadania dziś (w tym jedno agenta); B trzy dni temu; „Stare” poza zakresem.
    expect(today).toMatchObject({ count: 4, agents: 1 });
    expect(all.days.at(-4)!.count).toBe(1);
    expect(all.total).toBe(5);
    expect(all.max).toBe(4);

    const web = await heatmap(admin, '?project=WEB');
    expect(web.total).toBe(3);
    expect(web.days.at(-1)!.agents).toBe(1);
    expect((await heatmap(admin, '?actor=agents')).total).toBe(1);
    expect((await heatmap(admin, '?actor=humans')).total).toBe(4);
  });

  it('agent widzi tylko zmiany ze swojego zakresu', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    await as(admin).post('/tasks', { projectKey: 'OPS', title: 'Tajne' }).expect(201);
    const a = (
      await as(admin)
        .post('/agents', {
          name: 'Hermes',
          permissions: FULL,
          scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
        })
        .expect(201)
    ).body as { secret: string };
    expect((await heatmap(a.secret)).total).toBe(1); // tylko utworzenie projektu WEB
    await as(a.secret).get('/events/heatmap?project=OPS').expect(404);
  });

  it('błędna strefa czasowa i zakres: 400 z komunikatem po polsku', async () => {
    const r = await as(admin).get('/events/heatmap?tz=Mars/Olympus').expect(400);
    expect(JSON.stringify(r.body)).toContain('Nieznana strefa czasowa');
    await as(admin).get('/events/heatmap?weeks=60').expect(400);
  });
});
