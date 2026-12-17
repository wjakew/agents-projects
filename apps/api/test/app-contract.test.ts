import Ajv2020 from 'ajv/dist/2020';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssistantRunnerService } from '../src/assistant/assistant-runner.service';
import { buildAppOpenApi } from '../src/docs/openapi-app';
import { startFakeLlm } from './fake-llm';
import { startApp, type TestApp } from './helpers';
import { Phone, PHONE_PW as PW } from './phone';

/**
 * Kontrakt aplikacji (ADR-025) kontra działający serwer:
 * 1. każda trasa kontrolera jest w kontrakcie albo jawnie z niego wyłączona,
 * 2. odpowiedzi JSON z operacji GET (wywołane jak przez aplikację: klucz, token, DPoP) zgadzają się ze schematem,
 *    więc wygenerowany klient Swift je zdekoduje (brakujące pola wymagane i złe typy kończą test).
 */

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const METHODS: string[] = ['get', 'post', 'put', 'patch', 'delete'];
const doc = buildAppOpenApi();

/** Trasy, których aplikacja nie używa, z powodem. */
const EXCLUDED: Record<string, string> = {
  'GET /health': 'sprawdzanie usługi przez infrastrukturę',
  'GET /health/ready': 'sprawdzanie usługi przez infrastrukturę',
  'GET /health/agent': 'tylko agent',
  'GET /me/skill': 'tylko agent',
  'GET /me/skill/version': 'tylko agent',
  'GET /me/skill/bundle': 'tylko agent',
  ...Object.fromEntries(
    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => [`${m} /mcp`, 'serwer MCP agentów']),
  ),
  'GET /openapi.json': 'dokumentacja',
  'GET /mobile/openapi.json': 'dokumentacja',
  'GET /docs': 'dokumentacja',
  'POST /mail/webhooks/{provider}/{secret}': 'zdarzenia od dostawcy poczty',
  'POST /auth/login': 'logowanie przeglądarki (aplikacja: /mobile/auth/login)',
  'POST /auth/login/totp': 'logowanie przeglądarki (aplikacja: /mobile/auth/login/totp)',
  'POST /auth/logout': 'wylogowanie przeglądarki (aplikacja: /mobile/auth/logout)',
  'GET /onboarding': 'pierwsze uruchomienie instancji w przeglądarce',
  'POST /onboarding/admin': 'pierwsze uruchomienie instancji w przeglądarce',
};

let t: TestApp;
let llm: Awaited<ReturnType<typeof startFakeLlm>>;
let phone: Phone;
const ctx: Record<string, string> = {};

beforeAll(async () => {
  t = await startApp();
  await t.reset();
  ctx.annaId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  ctx.piotrId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  const admin = await t.login('anna@firma.pl', PW);
  const web = (m: Method, p: string, b?: object) => t.http()[m](`/api/v1${p}`).set('Cookie', admin).send(b);
  const appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
  phone = new Phone(t, appKey);
  await phone.login();

  // Dane, żeby odpowiedzi nie były puste: projekt, zadanie z komentarzem i podzadaniem, notatka, diagram,
  // artefakt, etykieta, zapisany filtr, zaproszenie, agent w trybie draft z propozycją i webhook agenta.
  await web('post', '/projects', { key: 'WEB', name: 'Strona www', description: 'Opis' }).expect(201);
  await web('post', '/tasks', {
    projectKey: 'WEB',
    title: 'Formularz kontaktowy',
    priority: 'high',
    dueDate: '2026-12-20',
    assigneeId: ctx.annaId,
    labels: ['frontend'],
  }).expect(201);
  await web('post', '/tasks', { projectKey: 'WEB', title: 'Walidacja', parentKey: 'WEB-1' }).expect(201);
  await web('patch', '/tasks/WEB-1', { status: 'in_progress' }).expect(200);
  await web('post', '/tasks/WEB-1/comments', { body: 'Pierwszy komentarz @Piotr Kowal' }).expect(201);
  await web('post', '/notes', { title: 'Plan', body: '# Zakres\n- pola', projectKey: 'WEB' }).expect(201);
  await web('patch', '/notes/N-1', { body: '# Zakres\n- pola\n- walidacja' }).expect(200);
  await web('post', '/diagrams', { title: 'Architektura', mermaid: 'flowchart LR\n api --> db' }).expect(201);
  await web('post', '/artifacts', { title: 'Raport', html: '<h1>Raport</h1>' }).expect(201);
  await web('post', '/invitations', { email: 'tomasz@firma.pl', role: 'member' }).expect(201);
  ctx.inviteToken = t.mail.lastToken('invite');
  const agent = (
    await web('post', '/agents', {
      name: 'Hermes',
      permissions: { tasks: ['read', 'update'], diagrams: ['read', 'update'], webhooks: ['read', 'create'] },
      scope: { mode: 'all', standalone: true },
      mode: 'draft',
      ownerId: ctx.annaId,
    }).expect(201)
  ).body as { agent: { id: string }; secret: string };
  ctx.agentId = agent.agent.id;
  const asAgent = (m: Method, p: string, b?: object) =>
    t.http()[m](`/api/v1${p}`).set('Authorization', `Bearer ${agent.secret}`).send(b);
  await asAgent('patch', '/tasks/WEB-1', { priority: 'low' }).expect(202);
  await asAgent('post', '/diagrams/D-1/ops', {
    baseVersion: 1,
    ops: [{ op: 'add_node', label: 'Redis', shape: 'cylinder', near: 'api' }],
  }).expect(202);
  const hook = await asAgent('post', '/webhooks', {
    url: 'http://127.0.0.1:9/hook',
    eventTypes: ['task.created'],
  });
  if (hook.status === 201) ctx.webhookId = hook.body.webhook.id;
  const proposals = (await web('get', '/proposals?status=pending').expect(200)).body as { id: string }[];
  ctx.proposalId = proposals.at(-1)!.id;
  // Czat (ADR-028): wiadomość z wzmianką, odnośnikiem, reakcją, odpowiedzią i przypięciem.
  const chat = (
    await web('post', '/chat/channels/ogolny/messages', { body: '@Piotr Kowal zobacz #WEB-1 i #A-1' }).expect(
      201,
    )
  ).body as { id: string };
  ctx.chatMessageId = chat.id;
  await web('post', '/chat/channels/ogolny/messages', { body: 'Odpowiedź', parentId: chat.id }).expect(201);
  await web('put', `/chat/messages/${chat.id}/reactions/like`).expect(200);
  await web('put', `/chat/messages/${chat.id}/pin`).expect(200);
  ctx.taskRevisionId = String(((await web('get', '/tasks/WEB-1/revisions')).body as { id: number }[])[0]?.id);
  await web('post', '/projects/WEB/comments', { body: 'Dyskusja o zakresie' }).expect(201);

  // Agent AI (ADR-029) na fałszywym dostawcy: rozmowa z jednym krokiem narzędzia i zakończony przebieg.
  llm = await startFakeLlm();
  await web('put', '/admin/assistant/settings', {
    enabled: true,
    provider: 'compatible',
    model: 'fake-1',
    baseUrl: llm.baseUrl,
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
  }).expect(200);
  llm.script.push(
    { tools: [{ name: 'get_task', args: { key: 'WEB-1' } }] },
    { text: 'WEB-1 jest **w toku**.' },
  );
  const start = (await web('post', '/assistant/conversations', { message: 'Co z WEB-1?' }).expect(202))
    .body as {
    conversation: { id: string };
    run: { id: string };
  };
  ctx.conversationId = start.conversation.id;
  ctx.assistantRunId = start.run.id;
  const runner = t.moduleRef.get(AssistantRunnerService);
  for (let i = 0; i < 200; i++) {
    runner.kick();
    const r = (await web('get', `/assistant/runs/${start.run.id}`).expect(200)).body as { status: string };
    if (!['queued', 'running'].includes(r.status)) break;
    await new Promise((res) => setTimeout(res, 50));
  }
}, 180_000);
afterAll(async () => {
  await t.close();
  await llm?.close();
});

/** Wartość parametru ścieżki dla operacji GET (te same obiekty, które utworzył beforeAll). */
function resolve(path: string): string | null {
  let out = path;
  const keys: [string, string][] = [
    ['/projects/{key}', 'WEB'],
    ['/tasks/{key}', 'WEB-1'],
    ['/notes/{key}', 'N-1'],
    ['/diagrams/{key}', 'D-1'],
    ['/artifacts/{key}', 'A-1'],
    ['/chat/channels/{slug}', 'ogolny'],
  ];
  for (const [prefix, v] of keys) if (out.startsWith(prefix)) out = out.replace(/\{(key|slug)\}/, v);
  const ids: [RegExp, string | undefined][] = [
    [/^\/proposals\/\{id\}/, ctx.proposalId],
    [/^\/chat\/messages\/\{id\}/, ctx.chatMessageId],
    [/^\/agents\/\{id\}/, ctx.agentId],
    [/^\/webhooks\/\{id\}/, ctx.webhookId],
    [/^\/users\/\{id\}/, ctx.piotrId],
    [/^\/invitations\/token\/\{token\}/, ctx.inviteToken],
    [/^\/assistant\/conversations\/\{id\}/, ctx.conversationId],
    [/^\/(admin\/)?assistant\/runs\/\{id\}/, ctx.assistantRunId],
  ];
  for (const [re, v] of ids) if (re.test(out)) out = out.replace(/\{(id|token)\}/, v ?? '{brak}');
  if (out.includes('{')) return null;
  const query: Record<string, string> = {
    '/search': `q=Formularz`,
    '/webhooks': `agentId=${ctx.agentId}`,
  };
  return query[out] ? `${out}?${query[out]}` : out;
}

/** GET sprawdzane w innych testach, bo wymagają stanu, którego tu nie ma. */
const SKIP_GET: Record<string, string> = {
  '/mobile/push/{pushId}': 'wymaga wysłanego powiadomienia push (test/mobile-push.test.ts)',
};

/** Ajv 2020-12 z komponentami kontraktu pod identyfikatorem `app`. */
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
ajv.addSchema({ $id: 'app', components: doc.components });
const compile = (schema: object) =>
  ajv.compile(JSON.parse(JSON.stringify(schema).replaceAll('"#/components/', '"app#/components/')));

describe('kontrakt aplikacji kontra serwer', () => {
  it('każda trasa kontrolera jest w kontrakcie albo jawnie wyłączona', () => {
    const express = t.app.getHttpAdapter().getInstance() as {
      router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
    };
    const inDoc = new Set(
      Object.entries(doc.paths).flatMap(([p, item]) =>
        Object.keys(item).map((m) => `${m.toUpperCase()} ${p}`),
      ),
    );
    const missing: string[] = [];
    for (const layer of express.router.stack) {
      // Warstwy bez ścieżki kontrolera (pośredniki pod samym /api/v1) nie są operacjami.
      if (!layer.route?.path || layer.route.path === '/api/v1') continue;
      const p = layer.route.path.replace(/^\/api\/v1/, '').replace(/:([A-Za-z]+)/g, '{$1}');
      for (const m of Object.keys(layer.route.methods).filter((x) => METHODS.includes(x))) {
        const r = `${m.toUpperCase()} ${p}`;
        if (!inDoc.has(r) && !EXCLUDED[r]) missing.push(r);
      }
    }
    expect(missing.sort()).toEqual([]);
  });

  const gets = Object.entries(doc.paths).flatMap(([p, item]) => {
    const o = (
      item as Record<string, { responses: Record<string, { content?: Record<string, { schema: object }> }> }>
    ).get;
    const json = o?.responses['200']?.content?.['application/json']?.schema;
    return o && json && p !== '/stream' && !SKIP_GET[p] ? [{ path: p, schema: json }] : [];
  });

  it.each(gets)('GET $path zwraca dane zgodne ze schematem', async ({ path, schema }) => {
    const url = resolve(path);
    if (!url) throw new Error(`Brak wartości parametru dla ${path}: dodaj ją w resolve()`);
    const res = await phone.req('get', url, { dpop: true });
    expect(res.status, `${url}: ${JSON.stringify(res.body)}`).toBe(200);
    const validate = compile(schema);
    const ok = validate(res.body);
    expect(ok, `${url}: ${ajv.errorsText(validate.errors, { separator: '\n' })}`).toBe(true);
  });
});
