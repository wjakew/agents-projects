import type {
  AssistantAdminRunDetailDto,
  AssistantAdminRunDto,
  AssistantAdminUsageDto,
  AssistantConversationDetailDto,
  AssistantRunDto,
  AssistantSettingsDto,
  AssistantStartDto,
  AssistantStatusDto,
  CommentDto,
  EventPageDto,
  NotificationPageDto,
  TaskDetailDto,
} from '@ap/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AssistantRunnerService } from '../src/assistant/assistant-runner.service';
import { startFakeLlm } from './fake-llm';
import { startApp, type TestApp } from './helpers';

/** Agent AI (ADR-029): ustawienia, rozmowy, narzędzia w imieniu osoby, potwierdzenia, wzmianki, panel admina. */
const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let llm: Awaited<ReturnType<typeof startFakeLlm>>;
let admin: string;
let member: string;
let memberId: string;
let viewer: string;

beforeAll(async () => {
  t = await startApp();
  llm = await startFakeLlm();
});
afterAll(async () => {
  await t.close();
  await llm.close();
});
beforeEach(async () => {
  await t.reset();
  llm.requests.length = 0;
  llm.script.length = 0;
  llm.delay = 0;
  await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  memberId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Zieliński');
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
    put: (p: string, b?: object) => h(t.http().put(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => h(t.http().patch(`/api/v1${p}`)).send(b),
    del: (p: string) => h(t.http().delete(`/api/v1${p}`)),
  };
};

const SETTINGS = {
  enabled: true,
  provider: 'compatible',
  model: 'fake-1',
  apiKey: 'sk-test-1234567890abcd',
  displayName: 'Agent AI',
  instructions: '',
  allowedRoles: ['admin', 'member', 'viewer'],
  mentionsEnabled: true,
  answerAgents: false,
  monthlyBudgetUsd: 0,
  dailyRequestsPerUser: 100,
  maxSteps: 12,
  maxWritesPerRun: 20,
  priceInputUsd: 4,
  priceOutputUsd: 20,
  priceCachedUsd: 0.2,
  retentionDays: 90,
};

async function enable(over: object = {}): Promise<AssistantSettingsDto> {
  const r = await as(admin).put('/admin/assistant/settings', { ...SETTINGS, baseUrl: llm.baseUrl, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

const runner = () => t.moduleRef.get(AssistantRunnerService);

/** Czeka, aż przebieg skończy pracę (albo zatrzyma się na potwierdzeniu). */
async function settle(auth: string, runId: string): Promise<AssistantRunDto> {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    runner().kick();
    const r = await as(auth).get(`/assistant/runs/${runId}`).expect(200);
    if (!['queued', 'running'].includes(r.body.status)) return r.body;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('Przebieg nie skończył się w 10 s');
}

async function ask(auth: string, message: string, context?: object): Promise<AssistantStartDto> {
  const r = await as(auth).post('/assistant/conversations', { message, context });
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  return r.body;
}

describe('ustawienia i dostęp', () => {
  it('wyłączony agent: status bez dostępu, wiadomość 403', async () => {
    const s = (await as(member).get('/assistant').expect(200)).body as AssistantStatusDto;
    expect(s.enabled).toBe(false);
    expect(s.available).toBe(false);
    await as(member).post('/assistant/conversations', { message: 'Cześć' }).expect(403);
  });

  it('administrator zapisuje dostawcę: klucz zaszyfrowany, w odpowiedzi tylko końcówka; zdarzenie w dzienniku', async () => {
    const s = await enable();
    expect(s.apiKeySet).toBe(true);
    expect(s.apiKeyHint).toBe('…abcd');
    expect(JSON.stringify(s)).not.toContain('sk-test');
    expect(s.principalId).toBeTruthy();
    const ev = (await as(admin).get('/events?limit=50').expect(200)).body as EventPageDto;
    expect(JSON.stringify(ev)).not.toContain('sk-test');
    // Wbudowany agent nie pojawia się na liście agentów z kluczami.
    const agents = (await as(admin).get('/agents').expect(200)).body as { id: string }[];
    expect(agents.find((a) => a.id === s.principalId)).toBeUndefined();
    await as(admin).patch(`/agents/${s.principalId}`, { name: 'Inny agent' }).expect(404);
    // Ponowny zapis bez klucza zostawia zapisany klucz.
    const again = await enable({ apiKey: undefined, displayName: 'Asystent' });
    expect(again.apiKeyHint).toBe('…abcd');
    expect(again.principalId).toBe(s.principalId);
  });

  it('tylko administrator widzi ustawienia; member dostaje 403', async () => {
    await as(member).get('/admin/assistant/settings').expect(403);
    await as(member).put('/admin/assistant/settings', SETTINGS).expect(403);
  });

  it('test połączenia i lista modeli z fałszywym dostawcą', async () => {
    await enable();
    const r = (await as(admin).post('/admin/assistant/test', {}).expect(200)).body;
    expect(r.ok).toBe(true);
    const m = (await as(admin).post('/admin/assistant/models', {}).expect(200)).body;
    expect(m.models.map((x: { id: string }) => x.id)).toContain('fake-1');
  });

  it('rola spoza listy nie ma dostępu', async () => {
    await enable({ allowedRoles: ['admin', 'member'] });
    const s = (await as(viewer).get('/assistant').expect(200)).body as AssistantStatusDto;
    expect(s.available).toBe(false);
    await as(viewer).post('/assistant/conversations', { message: 'Cześć' }).expect(403);
  });
});

describe('rozmowa', () => {
  it('odpowiedź tekstowa, tytuł z pierwszej wiadomości, koszt i tokeny', async () => {
    await enable();
    llm.script.push({ text: 'Dzień dobry! W czym pomóc?' });
    const start = await ask(member, 'Cześć, co potrafisz?');
    expect(start.conversation.title).toBe('Cześć, co potrafisz?');
    const run = await settle(member, start.run.id);
    expect(run.status).toBe('succeeded');
    expect(run.usage.inputTokens).toBe(600);
    expect(run.usage.cachedTokens).toBe(400);
    expect(run.usage.outputTokens).toBe(100);
    expect(run.usage.costUsd).toBeGreaterThan(0);
    const d = (await as(member).get(`/assistant/conversations/${start.conversation.id}`).expect(200))
      .body as AssistantConversationDetailDto;
    expect(d.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(d.messages[1]!.content).toEqual([{ type: 'text', text: 'Dzień dobry! W czym pomóc?' }]);
    // Prompt systemowy mówi, w czyim imieniu działa agent.
    expect(llm.requests[0]!.messages[0]!.content).toContain('Piotr Zieliński');
    // Rozmowy są prywatne.
    await as(admin).get(`/assistant/conversations/${start.conversation.id}`).expect(404);
  });

  it('narzędzia w imieniu osoby: zadanie z autorem Agent AI i onBehalfOf w zdarzeniu', async () => {
    const s = await enable();
    await as(admin).post('/projects', { key: 'web', name: 'Strona' }).expect(201);
    llm.script.push(
      {
        text: 'Zakładam zadanie.',
        tools: [{ name: 'create_task', args: { title: 'Napisać testy', projectKey: 'WEB' } }],
      },
      { text: 'Założyłem #WEB-1 Napisać testy.' },
    );
    const start = await ask(member, 'Załóż zadanie „Napisać testy” w WEB');
    const run = await settle(member, start.run.id);
    expect(run.status).toBe('succeeded');
    expect(run.writes).toBe(1);
    const task = (await as(member).get('/tasks/WEB-1').expect(200)).body as TaskDetailDto;
    expect(task.title).toBe('Napisać testy');
    const ev = (await as(admin).get('/events?limit=50').expect(200)).body as EventPageDto;
    const created = ev.items.find((e) => e.type === 'task.created')!;
    expect(created.actor?.id).toBe(s.principalId);
    expect(created.data).toMatchObject({ onBehalfOf: memberId, via: 'assistant' });
    // Narzędzia z serwera MCP, bez narzędzi tożsamości agenta z kluczem.
    const tools = llm.requests[0]!.tools!.map((x) => x.function.name);
    expect(tools).toContain('create_task');
    expect(tools).not.toContain('whoami');
    expect(tools).not.toContain('create_webhook');
    // Wynik narzędzia wrócił do modelu.
    expect(llm.requests[1]!.messages.some((m) => m.role === 'tool' && m.content?.includes('WEB-1'))).toBe(
      true,
    );
    const d = (await as(member).get(`/assistant/conversations/${start.conversation.id}`).expect(200))
      .body as AssistantConversationDetailDto;
    const step = d.messages[1]!.content.find((b) => b.type === 'tool');
    expect(step).toMatchObject({ tool: 'create_task', status: 'ok', object: { key: 'WEB-1' } });
  });

  it('Viewer: tylko narzędzia do odczytu', async () => {
    await enable();
    llm.script.push({ text: 'Mogę tylko czytać.' });
    const start = await ask(viewer, 'Załóż zadanie');
    await settle(viewer, start.run.id);
    const tools = llm.requests[0]!.tools!.map((x) => x.function.name);
    expect(tools).toContain('search_tasks');
    expect(tools).not.toContain('create_task');
    expect(tools).not.toContain('delete_task');
  });

  it('usunięcie wymaga potwierdzenia; odrzucenie nie usuwa', async () => {
    await enable();
    await as(member).post('/tasks', { title: 'Stare' }).expect(201);
    llm.script.push({ tools: [{ name: 'delete_task', args: { key: 'T-1' } }] }, { text: 'Nie usunąłem.' });
    const start = await ask(member, 'Usuń T-1');
    const paused = await settle(member, start.run.id);
    expect(paused.status).toBe('awaiting_confirmation');
    let d = (await as(member).get(`/assistant/conversations/${start.conversation.id}`).expect(200))
      .body as AssistantConversationDetailDto;
    const card = d.messages[1]!.content.find((b) => b.type === 'confirm')!;
    expect(card).toMatchObject({ status: 'pending', tool: 'delete_task' });
    // Nowa wiadomość czeka, aż przebieg się skończy.
    await as(member)
      .post(`/assistant/conversations/${start.conversation.id}/messages`, { message: 'i jeszcze' })
      .expect(409);
    if (card.type !== 'confirm') throw new Error();
    await as(member)
      .post(`/assistant/runs/${start.run.id}/confirm`, { callId: card.callId, approve: false })
      .expect(200);
    const done = await settle(member, start.run.id);
    expect(done.status).toBe('succeeded');
    await as(member).get('/tasks/T-1').expect(200);
    d = (await as(member).get(`/assistant/conversations/${start.conversation.id}`).expect(200)).body;
    expect(d.messages[1]!.content.find((b) => b.type === 'confirm')).toMatchObject({ status: 'rejected' });
    expect(d.messages[1]!.content.find((b) => b.type === 'tool')).toMatchObject({ status: 'rejected' });
  });

  it('zatwierdzone usunięcie przenosi do kosza', async () => {
    await enable();
    await as(member).post('/tasks', { title: 'Stare' }).expect(201);
    llm.script.push({ tools: [{ name: 'delete_task', args: { key: 'T-1' } }] }, { text: 'Usunięte.' });
    const start = await ask(member, 'Usuń T-1');
    await settle(member, start.run.id);
    const d = (await as(member).get(`/assistant/conversations/${start.conversation.id}`).expect(200))
      .body as AssistantConversationDetailDto;
    const card = d.messages[1]!.content.find((b) => b.type === 'confirm');
    if (card?.type !== 'confirm') throw new Error('brak karty');
    await as(member)
      .post(`/assistant/runs/${start.run.id}/confirm`, { callId: card.callId, approve: true })
      .expect(200);
    expect((await settle(member, start.run.id)).status).toBe('succeeded');
    await as(member).get('/tasks/T-1').expect(404);
  });

  it('limit dzienny: 429 po wyczerpaniu', async () => {
    await enable({ dailyRequestsPerUser: 1 });
    llm.script.push({ text: 'Raz.' });
    const start = await ask(member, 'Pierwsze');
    await settle(member, start.run.id);
    const r = await as(member).post(`/assistant/conversations/${start.conversation.id}/messages`, {
      message: 'Drugie',
    });
    expect(r.status).toBe(429);
  });

  it('przerwanie przebiegu w toku', async () => {
    await enable();
    llm.delay = 1500;
    llm.script.push({ text: 'Długa odpowiedź' });
    const start = await ask(member, 'Policz coś długo');
    const end = Date.now() + 5000;
    while (
      (await as(member).get(`/assistant/runs/${start.run.id}`)).body.status === 'queued' &&
      Date.now() < end
    )
      await new Promise((r) => setTimeout(r, 30));
    await as(member).post(`/assistant/runs/${start.run.id}/cancel`).expect(200);
    const run = await settle(member, start.run.id);
    expect(run.status).toBe('cancelled');
  });

  it('kontekst z obiektu trafia do promptu; nieistniejący obiekt to 404', async () => {
    await enable();
    await as(member).post('/tasks', { title: 'Zadanie' }).expect(201);
    llm.script.push({ text: 'OK' });
    const start = await ask(member, 'Podsumuj to', { type: 'task', key: 't-1' });
    expect(start.conversation.context).toEqual({ type: 'task', key: 'T-1' });
    await settle(member, start.run.id);
    expect(llm.requests[0]!.messages[0]!.content).toContain('zadanie T-1');
    await as(member)
      .post('/assistant/conversations', { message: 'x', context: { type: 'task', key: 'T-99' } })
      .expect(404);
  });

  it('strumień SSE kończy się run.finished z wiadomością', async () => {
    await enable();
    llm.script.push({ text: 'Strumień działa poprawnie.' });
    const start = await ask(member, 'Test strumienia');
    await settle(member, start.run.id);
    const r = await as(member)
      .get(`/assistant/runs/${start.run.id}/stream`)
      .buffer(true)
      .parse((res, cb) => {
        let raw = '';
        res.on('data', (c: Buffer) => {
          raw += c.toString();
        });
        res.on('end', () => cb(null, raw));
      });
    const text = r.body as string;
    expect(text).toContain('event: run.started');
    expect(text).toContain('event: text.delta');
    expect(text).toContain('event: run.finished');
    // Wznowienie od ostatniego zdarzenia: tylko run.finished.
    const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    const last = ids[ids.length - 2]!;
    const r2 = await as(member)
      .get(`/assistant/runs/${start.run.id}/stream`)
      .set('Last-Event-ID', String(last))
      .buffer(true)
      .parse((res, cb) => {
        let raw = '';
        res.on('data', (c: Buffer) => {
          raw += c.toString();
        });
        res.on('end', () => cb(null, raw));
      });
    expect((r2.body as string).match(/^event: /gm)).toHaveLength(1);
  });
});

describe('wzmianki', () => {
  it('@Agent AI w komentarzu: odpowiedź pod zadaniem od Agenta AI z oznaczeniem osoby', async () => {
    const s = await enable();
    await as(member).post('/tasks', { title: 'Wdrożenie' }).expect(201);
    llm.script.push((req) => {
      // Kontekst wzmianki: wątek komentarzy i prośba.
      expect(req.messages[1]!.content).toContain('Prośba od Piotr Zieliński');
      expect(req.tools!.map((x) => x.function.name)).not.toContain('delete_task');
      return { text: 'Zadanie T-1 jest w statusie Do zrobienia.' };
    });
    await as(member).post('/tasks/T-1/comments', { body: '@Agent AI jaki jest stan?' }).expect(201);
    const end = Date.now() + 10_000;
    let list: CommentDto[] = [];
    while (Date.now() < end) {
      runner().kick();
      list = (await as(member).get('/tasks/T-1/comments').expect(200)).body;
      if (list.length > 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(list).toHaveLength(2);
    expect(list[1]!.author?.id).toBe(s.principalId);
    expect(list[1]!.body).toBe('@Piotr Zieliński Zadanie T-1 jest w statusie Do zrobienia.');
    expect(list[1]!.mentions.map((m) => m.id)).toContain(memberId);
    // Osoba dostaje powiadomienie o odpowiedzi.
    const n = (await as(member).get('/notifications').expect(200)).body as NotificationPageDto;
    expect(n.items.some((x) => x.type === 'mention' && x.actor?.id === s.principalId)).toBe(true);
    // Administrator widzi treść odpowiedzi na wzmiankę.
    const runs = (await as(admin).get('/admin/assistant/runs').expect(200)).body as AssistantAdminRunDto[];
    expect(runs[0]).toMatchObject({ trigger: 'mention', status: 'succeeded', objectKey: 'T-1' });
    const detail = (await as(admin).get(`/admin/assistant/runs/${runs[0]!.id}`).expect(200))
      .body as AssistantAdminRunDetailDto;
    expect(detail.reply).toBe('Zadanie T-1 jest w statusie Do zrobienia.');
  });

  it('wzmianka w czacie: odpowiedź w wątku wiadomości', async () => {
    const s = await enable();
    llm.script.push({ text: 'Jestem.' });
    const m = (
      await as(member).post('/chat/channels/ogolny/messages', { body: '@Agent AI jesteś?' }).expect(201)
    ).body;
    const end = Date.now() + 10_000;
    let replies: { author: { id: string } | null; body: string }[] = [];
    while (Date.now() < end) {
      runner().kick();
      replies = (await as(member).get(`/chat/messages/${m.id}/replies`).expect(200)).body;
      if (replies.length) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(replies[0]).toMatchObject({ author: { id: s.principalId }, body: '@Piotr Zieliński Jestem.' });
  });

  it('wyłączone wzmianki: brak odpowiedzi', async () => {
    await enable({ mentionsEnabled: false });
    await as(member).post('/tasks', { title: 'Wdrożenie' }).expect(201);
    await as(member).post('/tasks/T-1/comments', { body: '@Agent AI pomóż' }).expect(201);
    await runner().idle();
    runner().kick();
    await new Promise((r) => setTimeout(r, 300));
    await runner().idle();
    expect((await as(member).get('/tasks/T-1/comments').expect(200)).body).toHaveLength(1);
    expect(llm.requests).toHaveLength(0);
  });

  it('komentarze pod projektem', async () => {
    await as(admin).post('/projects', { key: 'web', name: 'Strona' }).expect(201);
    await as(member).post('/projects/WEB/comments', { body: 'Pierwszy' }).expect(201);
    const list = (await as(viewer).get('/projects/WEB/comments').expect(200)).body as CommentDto[];
    expect(list.map((c) => c.body)).toEqual(['Pierwszy']);
    await as(viewer).post('/projects/WEB/comments', { body: 'x' }).expect(403);
  });
});

describe('panel administratora', () => {
  it('zużycie: przebiegi, tokeny, koszt, osoby i narzędzia; prywatne rozmowy bez treści', async () => {
    await enable();
    llm.script.push({ tools: [{ name: 'search_tasks', args: {} }] }, { text: 'Brak zadań.' });
    const start = await ask(member, 'Jakie mam zadania?');
    await settle(member, start.run.id);
    const u = (await as(admin).get('/admin/assistant/usage?days=7').expect(200))
      .body as AssistantAdminUsageDto;
    expect(u.totals.runs).toBe(1);
    expect(u.totals.chatRuns).toBe(1);
    expect(u.totals.toolCalls).toBe(1);
    expect(u.totals.costUsd).toBeGreaterThan(0);
    expect(u.daily).toHaveLength(7);
    expect(u.users[0]!.user.id).toBe(memberId);
    expect(u.tools[0]).toMatchObject({ tool: 'search_tasks', calls: 1 });
    const runs = (await as(admin).get('/admin/assistant/runs').expect(200)).body as AssistantAdminRunDto[];
    const detail = (await as(admin).get(`/admin/assistant/runs/${runs[0]!.id}`).expect(200))
      .body as AssistantAdminRunDetailDto;
    expect(detail.where).toBe('Jakie mam zadania?');
    expect(detail.toolCalls[0]).toMatchObject({ tool: 'search_tasks', args: null });
    expect(detail.reply).toBeNull();
  });
});
