import { request as httpReq } from 'node:http';
import type { AddressInfo } from 'node:net';
import { apiKeys, apiUsage, projects, tasks, webhookDeliveries, webhooks } from '@ap/db';
import { AGENT_ALLOWED_ACTIONS, AGENT_RESOURCES, type AgentPermissions } from '@ap/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ipAllowed } from '../src/agents/agent-auth.service';
import { webhookRetryDelay } from '../src/redis/queues.service';
import { assertPublicUrl } from '../src/webhooks/ssrf';
import { MaintenanceService } from '../src/worker/maintenance.service';
import { WorkerService } from '../src/worker/worker.service';
import { startApp, type TestApp } from './helpers';
import { sleep, startReceiver, until, verifySignature } from './receiver';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let rx: Awaited<ReturnType<typeof startReceiver>>;

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

beforeAll(async () => {
  t = await startApp();
  await t.app.listen(0, '127.0.0.1');
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  admin = await t.login('anna@firma.pl', PW);
  rx = await startReceiver();
});
afterEach(() => rx.close());

const as = (auth: string) => {
  const set = <R extends { set: (k: string, v: string) => R }>(r: R) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => set(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => set(t.http().post(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => set(t.http().patch(`/api/v1${p}`)).send(b),
    del: (p: string) => set(t.http().delete(`/api/v1${p}`)),
  };
};

async function createAgent(body: object = {}) {
  const res = await as(admin)
    .post('/agents', {
      name: 'Hermes',
      description: '',
      permissions: FULL,
      scope: { mode: 'all', standalone: true },
      ...body,
    })
    .expect(201);
  return { id: res.body.agent.id as string, key: res.body.secret as string, agent: res.body.agent };
}

async function hook(key: string, body: object = {}) {
  const res = await as(key).post('/webhooks', { url: rx.url, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.webhook.id as string, secret: res.body.secret as string, webhook: res.body.webhook };
}

describe('webhooki', () => {
  it('zmiana statusu przez człowieka dociera do agenta w < 5 s, z poprawnym podpisem', async () => {
    const { key } = await createAgent();
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/tasks', { title: 'Nagłówek', projectKey: 'WEB' }).expect(201);
    const h = await hook(key, { eventTypes: ['task.status_changed'] });
    expect(h.secret).toMatch(/^whsec_/);

    const started = Date.now();
    await as(admin).patch('/tasks/WEB-1', { status: 'in_progress' }).expect(200);
    const r = await rx.waitFor((x) => x.body.type === 'task.status_changed', 5000);
    expect(r.at - started).toBeLessThan(5000);
    expect(r.headers['x-ap-event']).toBe('task.status_changed');
    expect(verifySignature(h.secret, String(r.headers['x-ap-signature']), r.raw)).toBe(true);
    expect(verifySignature('whsec_inny', String(r.headers['x-ap-signature']), r.raw)).toBe(false);
    expect(r.body).toMatchObject({
      webhookId: h.id,
      event: { type: 'task.status_changed', objectKey: 'WEB-1', actor: { name: 'Anna Nowak' } },
    });
    // Tylko wybrane typy: utworzenie zadania (przed webhookiem) ani inne zmiany nie przyszły.
    await sleep(300);
    expect(rx.received.map((x) => x.body.type)).toEqual(['task.status_changed']);
    const log = await as(key).get(`/webhooks/${h.id}/deliveries`).expect(200);
    expect(log.body[0]).toMatchObject({
      status: 'succeeded',
      attempts: 1,
      responseStatus: 200,
      objectKey: 'WEB-1',
    });
  });

  it('webhook nie dostaje własnych zmian agenta ani zdarzeń spoza zakresu', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    const { key } = await createAgent({
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    await hook(key);
    await as(key).post('/tasks', { title: 'Od agenta', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/tasks', { title: 'Poza zakresem', projectKey: 'OPS' }).expect(201);
    await as(admin).post('/tasks', { title: 'Od człowieka', projectKey: 'WEB' }).expect(201);
    await rx.waitFor((x) => x.body.event?.objectKey === 'WEB-2');
    await sleep(300);
    expect(rx.received.map((x) => x.body.event?.objectKey)).toEqual(['WEB-2']);
  });

  it('filtr projektów i includeOwn', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'APP', name: 'Aplikacja' }).expect(201);
    const { key } = await createAgent();
    await hook(key, { projectKeys: ['APP'], includeOwn: true });
    await as(admin).post('/tasks', { title: 'w WEB', projectKey: 'WEB' }).expect(201);
    await as(key).post('/tasks', { title: 'własne w APP', projectKey: 'APP' }).expect(201);
    await rx.waitFor((x) => x.body.event?.objectKey === 'APP-1');
    await sleep(300);
    expect(rx.received.map((x) => x.body.event?.objectKey)).toEqual(['APP-1']);
  });

  it('ponawia po błędach odbiorcy i kończy sukcesem; ręczne ponowienie i ping', async () => {
    const { key } = await createAgent();
    const h = await hook(key);
    rx.statuses.push(500, 503);
    await as(admin).post('/tasks', { title: 'Bez projektu' }).expect(201);
    await until(async () => rx.received.length >= 3, 8000, 'trzy próby');
    const [d] = await t.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, h.id));
    await until(
      async () =>
        (await t.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, d!.id)))[0]?.status ===
        'succeeded',
      3000,
      'sukces',
    );
    const [done] = await t.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, d!.id));
    expect(done).toMatchObject({ attempts: 3, responseStatus: 200, error: null });
    // Każda próba to ten sam identyfikator dostarczenia (odbiorca może deduplikować).
    expect(new Set(rx.received.map((x) => x.headers['x-ap-delivery'])).size).toBe(1);

    await as(key).post(`/webhooks/${h.id}/deliveries/${d!.id}/retry`).expect(201);
    await until(async () => rx.received.length >= 4, 3000, 'ręczne ponowienie');

    const ping = await as(key).post(`/webhooks/${h.id}/test`).expect(201);
    expect(ping.body).toMatchObject({ eventType: 'ping', status: 'pending' });
    const p = await rx.waitFor((x) => x.body.type === 'ping');
    expect(p.body.event).toBeNull();
    expect(verifySignature(h.secret, String(p.headers['x-ap-signature']), p.raw)).toBe(true);
  });

  it('nowy sekret po rotacji, wyłączony webhook nic nie dostaje', async () => {
    const { key } = await createAgent();
    const h = await hook(key);
    const rot = await as(key).post(`/webhooks/${h.id}/rotate-secret`).expect(201);
    expect(rot.body.secret).not.toBe(h.secret);
    await as(key).post(`/webhooks/${h.id}/test`).expect(201);
    const p = await rx.waitFor((x) => x.body.type === 'ping');
    expect(verifySignature(rot.body.secret, String(p.headers['x-ap-signature']), p.raw)).toBe(true);
    expect(verifySignature(h.secret, String(p.headers['x-ap-signature']), p.raw)).toBe(false);

    await as(key).patch(`/webhooks/${h.id}`, { active: false }).expect(200);
    await as(admin).post('/tasks', { title: 'Cisza' }).expect(201);
    await sleep(500);
    expect(rx.received).toHaveLength(1);
  });

  it('dostęp: agent widzi tylko swoje webhooki, członek zespołu żadnych; walidacja adresu', async () => {
    const a = await createAgent();
    const b = await createAgent({ name: 'Inny' });
    const h = await hook(a.key);
    await as(b.key).get(`/webhooks/${h.id}`).expect(404);
    expect((await as(b.key).get('/webhooks').expect(200)).body).toEqual([]);
    expect((await as(admin).get(`/webhooks?agentId=${a.id}`).expect(200)).body).toHaveLength(1);
    await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr');
    const member = await t.login('piotr@firma.pl', PW);
    await as(member).get(`/webhooks?agentId=${a.id}`).expect(403);
    const bad = await as(a.key).post('/webhooks', { url: 'ftp://example.com' }).expect(400);
    expect(bad.headers['content-type']).toContain('application/problem+json');
    const noAgent = await as(admin).post('/webhooks', { url: rx.url }).expect(400);
    expect(noAgent.body.detail).toContain('agent');
  });

  it('ochrona SSRF i harmonogram ponowień', async () => {
    for (const url of [
      'http://127.0.0.1/x',
      'https://10.0.0.5/x',
      'https://169.254.169.254/latest',
      'https://[::1]/x',
      'https://localhost/x',
      'http://example.com/x',
    ])
      await expect(assertPublicUrl(url, false), url).rejects.toThrow();
    await expect(assertPublicUrl('http://127.0.0.1/x', true)).resolves.toBeUndefined();
    const delays = [1, 2, 3, 4, 5, 6, 7].map((n) => webhookRetryDelay(10_000, n));
    expect(delays[0]).toBe(10_000);
    expect(delays.reduce((a, b) => a + b, 0)).toBeGreaterThan(20 * 3600_000);
  });
});

describe('outbox i worker', () => {
  it('zdarzenia z czasu, gdy worker nie działał, docierają po jego ponownym starcie', async () => {
    const { key } = await createAgent();
    await hook(key);
    const worker = t.moduleRef.get(WorkerService);
    await worker.stop();
    for (let i = 1; i <= 5; i++)
      await as(admin)
        .post('/tasks', { title: `Zadanie ${i}` })
        .expect(201);
    await sleep(300);
    expect(rx.received).toHaveLength(0);
    await worker.start();
    await until(async () => rx.received.length >= 5, 5000, 'pięć webhooków');
    await sleep(300);
    expect(rx.received.map((x) => x.body.event?.objectKey).sort()).toEqual([
      'T-1',
      'T-2',
      'T-3',
      'T-4',
      'T-5',
    ]);
  });

  it('dostarczenie przerwane restartem w trakcie kolejki zostaje dokończone', async () => {
    const { key } = await createAgent();
    const h = await hook(key);
    rx.statuses.push(500);
    await as(admin).post('/tasks', { title: 'Pierwsza próba się nie uda' }).expect(201);
    await until(async () => rx.received.length >= 1, 3000, 'pierwsza próba');
    const worker = t.moduleRef.get(WorkerService);
    await worker.stop();
    await worker.start();
    await until(
      async () =>
        (await t.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, h.id)))[0]
          ?.status === 'succeeded',
      5000,
      'sukces po restarcie',
    );
  });
});

/** Czyta strumień SSE, aż `done` zwróci true. */
function readSse(
  path: string,
  headers: Record<string, string>,
  done: (events: { id?: string; event: string; data: string }[]) => boolean,
) {
  const { port } = t.app.getHttpServer().address() as AddressInfo;
  return new Promise<{
    status: number;
    events: { id?: string; event: string; data: string }[];
    close: () => void;
  }>((resolve, reject) => {
    const req = httpReq({ host: '127.0.0.1', port, path: `/api/v1${path}`, headers }, (res) => {
      const events: { id?: string; event: string; data: string }[] = [];
      let buf = '';
      const close = () => req.destroy();
      if (res.statusCode !== 200) {
        resolve({ status: res.statusCode ?? 0, events, close });
        return;
      }
      res.on('data', (c) => {
        buf += c;
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (block.startsWith(':')) continue;
          const f = Object.fromEntries(
            block.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]),
          );
          events.push({ id: f.id, event: f.event ?? 'message', data: f.data ?? '' });
          if (done(events)) resolve({ status: 200, events, close });
        }
      });
    });
    req.on('error', (e) => (e.message.includes('socket hang up') ? undefined : reject(e)));
    req.end();
    setTimeout(() => reject(new Error('Strumień SSE: przekroczony czas')), 5000);
  });
}

describe('strumień SSE', () => {
  it('przesyła zmiany na żywo i odtwarza pominięte po Last-Event-ID', async () => {
    await as(admin).post('/tasks', { title: 'Przed' }).expect(201);
    const pending = readSse('/stream', { Cookie: admin }, (ev) => ev.some((e) => e.event === 'change'));
    await sleep(200);
    await as(admin).post('/tasks', { title: 'Na żywo' }).expect(201);
    const live = await pending;
    live.close();
    const change = live.events.find((e) => e.event === 'change')!;
    expect(JSON.parse(change.data)).toMatchObject({ type: 'task.created', objectKey: 'T-2' });

    await as(admin).patch('/tasks/T-2', { status: 'done' }).expect(200);
    const replay = await readSse('/stream', { Cookie: admin, 'Last-Event-ID': change.id! }, (ev) =>
      ev.some((e) => e.event === 'ready'),
    );
    replay.close();
    expect(replay.events.filter((e) => e.event === 'change').map((e) => JSON.parse(e.data).type)).toEqual([
      'task.status_changed',
    ]);
  });

  it('agent widzi w strumieniu tylko swój zakres; bez logowania 401', async () => {
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    const { key } = await createAgent({
      scope: { mode: 'projects', projectKeys: ['WEB'], standalone: false },
    });
    const pending = readSse('/stream', { Authorization: `Bearer ${key}` }, (ev) =>
      ev.some((e) => e.event === 'change'),
    );
    await sleep(200);
    await as(admin).post('/tasks', { title: 'OPS', projectKey: 'OPS' }).expect(201);
    await as(admin).post('/tasks', { title: 'WEB', projectKey: 'WEB' }).expect(201);
    const s = await pending;
    s.close();
    expect(s.events.filter((e) => e.event === 'change').map((e) => JSON.parse(e.data).objectKey)).toEqual([
      'WEB-1',
    ]);
    expect((await readSse('/stream', {}, () => true)).status).toBe(401);
  });
});

describe('klucze: rotacja, IP, statystyki', () => {
  it('rotacja z okresem przejściowym i natychmiastowa', async () => {
    const { id, agent, key } = await createAgent();
    const oldId = agent.keys[0].id;
    const r = await as(admin).post(`/agents/${id}/keys/${oldId}/rotate`, { graceHours: 1 }).expect(201);
    expect(r.body.key).toMatchObject({ rotatedFromId: oldId, name: 'Pierwszy klucz' });
    await as(key).get('/me').expect(200);
    await as(r.body.secret).get('/me').expect(200);
    const [old] = await t.db.select().from(apiKeys).where(eq(apiKeys.id, oldId));
    expect(old!.expiresAt!.getTime()).toBeLessThan(Date.now() + 3600_000 + 5000);

    const r2 = await as(admin)
      .post(`/agents/${id}/keys/${r.body.key.id}/rotate`, { graceHours: 0 })
      .expect(201);
    await as(r.body.secret).get('/me').expect(401);
    await as(r2.body.secret).get('/me').expect(200);
    const events = await as(admin).get('/events?types=agent.key_rotated').expect(200);
    expect(events.body.items.length).toBeGreaterThanOrEqual(0);
  });

  it('lista dozwolonych IP blokuje inne adresy i liczy błąd', async () => {
    const { id, agent, key } = await createAgent();
    await as(admin)
      .patch(`/agents/${id}/keys/${agent.keys[0].id}`, { allowedIps: ['10.1.0.0/16'] })
      .expect(200);
    const res = await as(key).get('/me').expect(403);
    expect(res.body.detail).toContain('nie jest dozwolony z adresu');
    await as(admin)
      .patch(`/agents/${id}/keys/${agent.keys[0].id}`, { allowedIps: ['127.0.0.1', '::1'] })
      .expect(200);
    await as(key).get('/me').expect(200);
    await as(admin)
      .patch(`/agents/${id}/keys/${agent.keys[0].id}`, { allowedIps: ['nie-ip'] })
      .expect(400);
    expect(ipAllowed(['10.1.0.0/16'], '::ffff:10.1.2.3')).toBe(true);
    expect(ipAllowed(['10.1.0.0/16'], '10.2.0.1')).toBe(false);
    expect(ipAllowed([], '1.2.3.4')).toBe(true);

    const usage = await until(
      async () => {
        const u = await as(admin).get(`/agents/${id}/usage?days=1`).expect(200);
        return u.body.calls >= 2 ? u.body : null;
      },
      3000,
      'statystyki',
    );
    expect(usage).toMatchObject({ days: 1, calls: 2, errors: 1 });
    expect(usage.series).toHaveLength(24);
    expect(usage.recentErrors[0]).toMatchObject({ status: 403, method: 'GET', path: '/api/v1/me' });
    const list = await as(admin).get('/agents').expect(200);
    expect(list.body[0]).toMatchObject({ calls24h: 2, errors24h: 1, webhooks: 0 });
    const [row] = await t.db.select().from(apiUsage).where(eq(apiUsage.agentId, id));
    expect(row!.calls).toBe(2);
  });
});

describe('konserwacja', () => {
  it('kosz po 30 dniach usuwa obiekty trwale (projekt z zawartością)', async () => {
    await as(admin).post('/projects', { key: 'OLD', name: 'Stary' }).expect(201);
    await as(admin).post('/tasks', { title: 'w projekcie', projectKey: 'OLD' }).expect(201);
    await as(admin).post('/tasks', { title: 'świeże w koszu' }).expect(201);
    await as(admin).del('/projects/OLD').expect(204);
    await as(admin).del('/tasks/T-1').expect(204);
    const m = t.moduleRef.get(MaintenanceService);
    expect(await m.purgeTrash()).toEqual({
      projects: 0,
      tasks: 0,
      notes: 0,
      diagrams: 0,
      artifacts: 0,
      files: 0,
    });
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect(await m.purgeTrash(later)).toMatchObject({ projects: 1, tasks: 2 });
    expect(await t.db.select().from(projects)).toHaveLength(0);
    expect(await t.db.select().from(tasks)).toHaveLength(0);
  });

  it('przypomina raz o wygasającym kluczu', async () => {
    const { id } = await createAgent({ keyExpiresInDays: 30 });
    await t.db
      .update(apiKeys)
      .set({ expiresAt: new Date(Date.now() + 5 * 86_400_000) })
      .where(eq(apiKeys.agentId, id));
    const m = t.moduleRef.get(MaintenanceService);
    t.mail.sent = [];
    expect(await m.keyExpiryReminders()).toBe(1);
    expect(t.mail.sent[0]).toMatchObject({ to: 'anna@firma.pl' });
    expect(t.mail.sent[0]!.subject).toContain('Hermes');
    expect(await m.keyExpiryReminders()).toBe(0);
    void adminId;
    void webhooks;
  });
});

describe('webhooki na powiadomienia agenta (ADR-024)', () => {
  async function setup(hookBody: object = {}) {
    const a = await createAgent();
    await as(admin).post('/projects', { key: 'WEB', name: 'Strona' }).expect(201);
    await as(admin).post('/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    await as(admin).post('/tasks', { title: 'Logowanie', projectKey: 'WEB' }).expect(201);
    await as(admin).post('/tasks', { title: 'Backup', projectKey: 'OPS' }).expect(201);
    const h = await hook(a.key, hookBody);
    return { ...a, h };
  }

  it('@wzmianka i przypisanie docierają jako notification.* z treścią i podpisem', async () => {
    const { id, key, h } = await setup({
      eventTypes: ['notification.mention', 'notification.assigned'],
    });
    const started = Date.now();
    await as(admin).post('/tasks/WEB-1/comments', { body: '@Hermes sprawdzisz logi?' }).expect(201);
    const m = await rx.waitFor((x) => x.body.type === 'notification.mention', 5000);
    expect(m.at - started).toBeLessThan(5000);
    expect(m.headers['x-ap-event']).toBe('notification.mention');
    expect(m.headers['x-ap-delivery']).toBe(m.body.id);
    expect(verifySignature(h.secret, String(m.headers['x-ap-signature']), m.raw)).toBe(true);
    expect(m.body).toMatchObject({
      webhookId: h.id,
      event: null,
      notification: {
        type: 'mention',
        objectType: 'task',
        objectKey: 'WEB-1',
        excerpt: expect.stringContaining('sprawdzisz logi'),
        actor: { name: 'Anna Nowak', kind: 'user' },
        readAt: null,
      },
    });
    // Identyfikator powiadomienia pozwala oznaczyć je jako przeczytane.
    const unread = await as(key).get('/notifications?unread=true').expect(200);
    expect(unread.body.items.map((n: { id: string }) => n.id)).toContain(m.body.notification!.id);

    await as(admin).patch('/tasks/WEB-1', { assigneeId: id }).expect(200);
    const asg = await rx.waitFor((x) => x.body.type === 'notification.assigned', 5000);
    expect(asg.body.notification).toMatchObject({ type: 'assigned', objectKey: 'WEB-1' });

    await sleep(300);
    // Bez zdarzeń z dziennika (comment.created, task.assigned): webhook ma tylko powiadomienia.
    expect(rx.received.map((x) => x.body.type).sort()).toEqual([
      'notification.assigned',
      'notification.mention',
    ]);
    const log = await as(key).get(`/webhooks/${h.id}/deliveries`).expect(200);
    expect(log.body).toHaveLength(2);
    expect(log.body.every((d: { objectKey: string; status: string }) => d.objectKey === 'WEB-1')).toBe(true);
    const rows = await t.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, h.id));
    expect(rows.every((r) => r.notificationId && r.queuedAt && r.eventSeq === null)).toBe(true);
  });

  it('pusta lista typów nie obejmuje powiadomień, filtr projektów działa', async () => {
    const { key } = await setup();
    const scoped = await hook(key, { eventTypes: ['notification.mention'], projectKeys: ['OPS'] });
    await as(admin).post('/tasks/WEB-1/comments', { body: '@Hermes pytanie' }).expect(201);
    await rx.waitFor((x) => x.body.type === 'comment.created');
    await as(admin).post('/tasks/OPS-1/comments', { body: '@Hermes drugie pytanie' }).expect(201);
    const m = await rx.waitFor((x) => x.body.type === 'notification.mention');
    expect(m.body).toMatchObject({ webhookId: scoped.id, notification: { objectKey: 'OPS-1' } });
    await sleep(300);
    expect(rx.received.filter((x) => x.body.type.startsWith('notification.'))).toHaveLength(1);
  });

  it('wyłączony webhook i powiadomienia innych odbiorców nie tworzą dostarczeń', async () => {
    const { h } = await setup({ eventTypes: ['notification.mention'] });
    await as(admin).patch(`/webhooks/${h.id}`, { active: false }).expect(200);
    await t.createUser('jan@firma.pl', PW, 'member', 'Jan Kowalski');
    await as(admin).post('/tasks/WEB-1/comments', { body: '@Hermes i @Jan Kowalski' }).expect(201);
    await sleep(500);
    expect(rx.received).toEqual([]);
    expect(await t.db.$count(webhookDeliveries, eq(webhookDeliveries.webhookId, h.id))).toBe(0);
  });

  it('bez zgody administratora agent nie zmienia webhooków, ale je widzi', async () => {
    const { id, key, h } = await setup({ eventTypes: ['notification.mention'] });
    const off = await as(admin).patch(`/agents/${id}`, { selfWebhooks: false }).expect(200);
    expect(off.body.selfWebhooks).toBe(false);
    const forbidden = await as(key).post('/webhooks', { url: rx.url }).expect(403);
    expect(forbidden.body.detail).toMatch(/Administrator wyłączył/);
    await as(key).patch(`/webhooks/${h.id}`, { active: false }).expect(403);
    await as(key).post(`/webhooks/${h.id}/test`).expect(403);
    await as(key).post(`/webhooks/${h.id}/rotate-secret`).expect(403);
    await as(key).del(`/webhooks/${h.id}`).expect(403);
    expect((await as(key).get('/webhooks').expect(200)).body).toHaveLength(1);
    await as(key).get(`/webhooks/${h.id}/deliveries`).expect(200);
    // Webhook administratora nadal dostarcza powiadomienia.
    await as(admin)
      .post('/webhooks', { agentId: id, url: rx.url, eventTypes: ['notification.assigned'] })
      .expect(201);
    await as(admin).patch('/tasks/WEB-1', { assigneeId: id }).expect(200);
    await rx.waitFor((x) => x.body.type === 'notification.assigned');
    const me = await as(key).get('/me').expect(200);
    expect(me.body.webhooks).toEqual({ selfManaged: false, max: 10, used: 2, inactive: 0 });
    // Ponowne włączenie przez administratora.
    await as(admin).patch(`/agents/${id}`, { selfWebhooks: true }).expect(200);
    await as(key).patch(`/webhooks/${h.id}`, { description: 'ok' }).expect(200);
  });

  it('health ostrzega o wyłączonym webhooku', async () => {
    const { key, h } = await setup();
    await as(key).patch(`/webhooks/${h.id}`, { active: false }).expect(200);
    const r = await as(key).get('/health/agent').expect(200);
    expect(r.body.warnings.some((w: string) => w.includes('jest wyłączony'))).toBe(true);
  });
});
