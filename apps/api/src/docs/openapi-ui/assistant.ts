import {
  ASSISTANT_CONTEXT_TYPES,
  ASSISTANT_PROVIDERS,
  ASSISTANT_RUN_STATUSES,
  assistantConnectionSchema,
  confirmAssistantRunSchema,
  createAssistantConversationSchema,
  ROLES,
  sendAssistantMessageSchema,
  updateAssistantConversationSchema,
  updateAssistantSettingsSchema,
} from '@ap/shared';
import {
  arr,
  body,
  dateTime,
  input,
  type Json,
  nullable,
  obj,
  ok,
  op,
  problem,
  q,
  ref,
  str,
} from '../openapi';
import type { UiPart } from '../openapi-app';

/*
 * Kontrakt aplikacji (ADR-025, ADR-029). Agent AI: prywatne rozmowy osoby z agentem, który działa w jej
 * imieniu (te same uprawnienia), postęp przebiegu przez SSE, potwierdzenia zmian i administracja agenta.
 */

const uuid = str(undefined, { format: 'uuid' });
const int = (description?: string) => ({ type: 'integer', ...(description ? { description } : {}) });
const num = (description?: string) => ({ type: 'number', ...(description ? { description } : {}) });
const bool = (description?: string) => ({ type: 'boolean', ...(description ? { description } : {}) });
const idParam = { name: 'id', in: 'path', required: true, schema: uuid };

const e400 = { '400': problem('Błąd walidacji (errors: lista pól)') };
const e401 = { '401': problem('Brak albo wygasła sesja') };
const e403 = { '403': problem('Agent AI wyłączony, brak dostępu dla roli albo przekroczony budżet') };
const e404 = { '404': problem('Rozmowa albo przebieg nie istnieje lub należy do kogoś innego') };
const e409 = { '409': problem('Agent jeszcze pracuje nad poprzednią wiadomością') };
const e429 = { '429': problem('Wyczerpany dzienny limit zapytań do agenta') };
const noContent = { '204': { description: 'Gotowe' } };

const tag = 'Agent AI';
const adminTag = 'Administracja: Agent AI';

const schemas: Record<string, Json> = {
  AssistantStatus: obj({
    enabled: bool('Administrator włączył Agenta AI'),
    available: bool('Ta osoba może używać zakładki Agent'),
    reason: nullable(str('Dlaczego niedostępny')),
    name: str('Nazwa agenta (np. Agent AI); wzmianka: @nazwa'),
    principalId: nullable(uuid),
    provider: str(undefined, { enum: [...ASSISTANT_PROVIDERS] }),
    model: str(),
    readOnly: bool('Rola Viewer: agent tylko czyta'),
    mentionsEnabled: bool(),
    limit: obj({ daily: int('0 = bez limitu'), usedToday: int() }),
  }),
  AssistantContext: obj({
    type: str(undefined, { enum: [...ASSISTANT_CONTEXT_TYPES] }),
    key: str(undefined, { examples: ['WEB-12'] }),
  }),
  AssistantObjectRef: obj({ type: str(), key: str(), title: str(), status: nullable(str()) }, [
    'type',
    'key',
    'title',
  ]),
  AssistantBlock: {
    description:
      'Blok wiadomości: tekst (markdown), krok narzędzia, prośba o potwierdzenie albo błąd. Rozróżniaj po `type`.',
    oneOf: [
      obj({ type: str(undefined, { const: 'text' }), text: str('Markdown') }),
      obj(
        {
          type: str(undefined, { const: 'tool' }),
          callId: str(),
          tool: str('Nazwa narzędzia, np. create_task'),
          label: str('Opis kroku dla człowieka'),
          status: str(undefined, { enum: ['running', 'ok', 'error', 'needs_confirmation', 'rejected'] }),
          write: bool('Krok zmienia dane'),
          summary: str(),
          object: nullable(ref('AssistantObjectRef')),
        },
        ['type', 'callId', 'tool', 'label', 'status', 'write'],
      ),
      obj({
        type: str(undefined, { const: 'confirm' }),
        callId: str(),
        tool: str(),
        title: str(),
        detail: str(),
        status: str(undefined, { enum: ['pending', 'approved', 'rejected'] }),
      }),
      obj({ type: str(undefined, { const: 'error' }), message: str() }),
    ],
  },
  AssistantMessage: obj({
    id: uuid,
    role: str(undefined, { enum: ['user', 'assistant'] }),
    runId: nullable(uuid),
    content: arr(ref('AssistantBlock')),
    createdAt: dateTime,
  }),
  AssistantUsage: obj({
    inputTokens: int(),
    cachedTokens: int(),
    outputTokens: int(),
    costUsd: num(),
  }),
  AssistantRun: obj({
    id: uuid,
    trigger: str('Rozmowa w zakładce Agent albo @wzmianka', { enum: ['chat', 'mention'] }),
    status: str(undefined, { enum: [...ASSISTANT_RUN_STATUSES] }),
    conversationId: nullable(uuid),
    model: nullable(str()),
    steps: int(),
    writes: int(),
    usage: ref('AssistantUsage'),
    latencyMs: nullable(int()),
    error: nullable(str()),
    createdAt: dateTime,
    finishedAt: nullable(dateTime),
  }),
  AssistantConversation: obj({
    id: uuid,
    title: str(),
    context: nullable(ref('AssistantContext')),
    source: str('web albo mobile'),
    createdAt: dateTime,
    updatedAt: dateTime,
    archived: bool(),
    lastRunStatus: nullable(str(undefined, { enum: [...ASSISTANT_RUN_STATUSES] })),
  }),
  AssistantConversationDetail: obj({
    id: uuid,
    title: str(),
    context: nullable(ref('AssistantContext')),
    source: str(),
    createdAt: dateTime,
    updatedAt: dateTime,
    archived: bool(),
    lastRunStatus: nullable(str(undefined, { enum: [...ASSISTANT_RUN_STATUSES] })),
    messages: arr(ref('AssistantMessage')),
    activeRun: { ...nullable(ref('AssistantRun')), description: 'W toku albo czeka na potwierdzenie' },
  }),
  AssistantStart: obj({
    conversation: ref('AssistantConversation'),
    message: ref('AssistantMessage'),
    run: ref('AssistantRun'),
  }),
  CreateAssistantConversation: input(createAssistantConversationSchema),
  SendAssistantMessage: input(sendAssistantMessageSchema),
  UpdateAssistantConversation: input(updateAssistantConversationSchema),
  ConfirmAssistantRun: input(confirmAssistantRunSchema),
  AssistantSettings: obj({
    enabled: bool(),
    provider: str(undefined, { enum: [...ASSISTANT_PROVIDERS] }),
    model: str(),
    baseUrl: nullable(str()),
    apiKeySet: bool('Klucz zapisany (zaszyfrowany; nigdy nie wraca)'),
    apiKeyHint: nullable(str('Ostatnie znaki klucza, np. …abcd')),
    displayName: str(),
    instructions: str(),
    allowedRoles: arr(str(undefined, { enum: [...ROLES] })),
    mentionsEnabled: bool(),
    answerAgents: bool(),
    monthlyBudgetUsd: num('0 = bez limitu'),
    dailyRequestsPerUser: int('0 = bez limitu'),
    maxSteps: int(),
    maxWritesPerRun: int(),
    priceInputUsd: num('USD za milion tokenów'),
    priceOutputUsd: num(),
    priceCachedUsd: num(),
    retentionDays: int(),
    lastTestAt: nullable(dateTime),
    lastTestOk: nullable(bool()),
    lastError: nullable(str()),
    monthCostUsd: num(),
    principalId: nullable(uuid),
    updatedAt: nullable(dateTime),
  }),
  UpdateAssistantSettings: input(updateAssistantSettingsSchema),
  AssistantConnection: input(assistantConnectionSchema.partial()),
  AssistantTestResult: obj({
    ok: bool(),
    model: str(),
    latencyMs: int(),
    tools: bool(),
    message: str(),
  }),
  AssistantModels: obj({ models: arr(obj({ id: str(), name: str() })) }),
  AssistantAdminUsage: obj({
    days: int(),
    totals: obj({
      runs: int(),
      chatRuns: int(),
      mentionRuns: int(),
      inputTokens: int(),
      cachedTokens: int(),
      outputTokens: int(),
      costUsd: num(),
      toolCalls: int(),
      writes: int(),
      errors: int(),
      p95Ms: nullable(int()),
    }),
    monthCostUsd: num(),
    monthlyBudgetUsd: num(),
    daily: arr(obj({ day: str(undefined, { format: 'date' }), runs: int(), costUsd: num(), tokens: int() })),
    users: arr(obj({ user: ref('PrincipalRef'), runs: int(), costUsd: num(), usedToday: int() })),
    tools: arr(obj({ tool: str(), calls: int(), errors: int() })),
  }),
  AssistantAdminRun: obj({
    id: uuid,
    trigger: str(undefined, { enum: ['chat', 'mention'] }),
    status: str(undefined, { enum: [...ASSISTANT_RUN_STATUSES] }),
    conversationId: nullable(uuid),
    model: nullable(str()),
    steps: int(),
    writes: int(),
    usage: ref('AssistantUsage'),
    latencyMs: nullable(int()),
    error: nullable(str()),
    createdAt: dateTime,
    finishedAt: nullable(dateTime),
    requestedBy: nullable(ref('PrincipalRef')),
    where: str('Tytuł rozmowy albo obiekt wzmianki'),
    objectType: nullable(str()),
    objectKey: nullable(str()),
  }),
  AssistantAdminRunDetail: obj({
    id: uuid,
    trigger: str(undefined, { enum: ['chat', 'mention'] }),
    status: str(undefined, { enum: [...ASSISTANT_RUN_STATUSES] }),
    conversationId: nullable(uuid),
    model: nullable(str()),
    steps: int(),
    writes: int(),
    usage: ref('AssistantUsage'),
    latencyMs: nullable(int()),
    error: nullable(str()),
    createdAt: dateTime,
    finishedAt: nullable(dateTime),
    requestedBy: nullable(ref('PrincipalRef')),
    where: str(),
    objectType: nullable(str()),
    objectKey: nullable(str()),
    toolCalls: arr(
      obj({
        tool: str(),
        status: str(),
        summary: str(),
        write: bool(),
        args: { description: 'Argumenty tylko przy wzmiankach; w prywatnych rozmowach null' },
        durationMs: nullable(int()),
        createdAt: dateTime,
      }),
    ),
    reply: { ...nullable(str()), description: 'Treść odpowiedzi tylko przy wzmiankach' },
  }),
};

const paths: Record<string, Json> = {
  '/assistant': {
    get: op('Stan Agenta AI dla mnie', {
      operationId: 'getAssistantStatus',
      tags: [tag],
      description: 'Czy pokazać zakładkę Agent (`available`), nazwę do wzmianek, model i dzienny limit.',
      responses: { ...ok(ref('AssistantStatus')), ...e401 },
    }),
  },
  '/assistant/conversations': {
    get: op('Moje rozmowy z agentem', {
      operationId: 'listAssistantConversations',
      tags: [tag],
      description: 'Od ostatnio zmienionej. Rozmowy są prywatne: widzi je tylko właściciel.',
      parameters: [
        q('q', 'Szukaj w tytułach'),
        q('before', 'Kursor: id ostatniej rozmowy z poprzedniej strony', uuid),
        q('limit', '1–100, domyślnie 50', { type: 'integer', minimum: 1, maximum: 100 }),
      ],
      responses: { ...ok(arr(ref('AssistantConversation'))), ...e401, ...e403 },
    }),
    post: op('Nowa rozmowa z pierwszą wiadomością', {
      operationId: 'createAssistantConversation',
      tags: [tag],
      description:
        'Zapisuje wiadomość i kolejkuje przebieg (202). Postęp: `GET /assistant/runs/{id}/stream`. `context` dołącza obiekt (np. zadanie), o który pytasz.',
      requestBody: body('CreateAssistantConversation'),
      responses: {
        ...ok(ref('AssistantStart'), 'Przyjęto, agent zaczyna pracę', '202'),
        ...e400,
        ...e401,
        ...e403,
        ...e429,
      },
    }),
  },
  '/assistant/conversations/{id}': {
    parameters: [idParam],
    get: op('Rozmowa z wiadomościami', {
      operationId: 'getAssistantConversation',
      tags: [tag],
      description: 'Gdy `activeRun` jest w toku, podłącz strumień, żeby zobaczyć dalszą pracę.',
      responses: { ...ok(ref('AssistantConversationDetail')), ...e401, ...e404 },
    }),
    patch: op('Zmień nazwę albo archiwizuj', {
      operationId: 'updateAssistantConversation',
      tags: [tag],
      requestBody: body('UpdateAssistantConversation'),
      responses: { ...ok(ref('AssistantConversation')), ...e400, ...e401, ...e404 },
    }),
    delete: op('Usuń rozmowę', {
      operationId: 'deleteAssistantConversation',
      tags: [tag],
      description: 'Przerywa pracę agenta w tej rozmowie. Zmiany, które agent już zrobił, zostają.',
      responses: { ...noContent, ...e401, ...e404 },
    }),
  },
  '/assistant/conversations/{id}/messages': {
    parameters: [idParam],
    post: op('Wyślij wiadomość do agenta', {
      operationId: 'sendAssistantMessage',
      tags: [tag],
      requestBody: body('SendAssistantMessage'),
      responses: {
        ...ok(ref('AssistantStart'), 'Przyjęto, agent zaczyna pracę', '202'),
        ...e400,
        ...e401,
        ...e403,
        ...e404,
        ...e409,
        ...e429,
      },
    }),
  },
  '/assistant/runs/{id}': {
    parameters: [idParam],
    get: op('Stan przebiegu', {
      operationId: 'getAssistantRun',
      tags: [tag],
      responses: { ...ok(ref('AssistantRun')), ...e401, ...e404 },
    }),
  },
  '/assistant/runs/{id}/stream': {
    parameters: [idParam],
    get: op('Postęp przebiegu (Server-Sent Events)', {
      operationId: 'streamAssistantRun',
      tags: [tag],
      description: [
        'Zdarzenia: `run.started`, `text.delta` ({text}), `tool.started` ({callId, tool, label, write}),',
        '`tool.finished` ({callId, status, summary, object}), `confirm.required`, `run.finished` ({run, message}).',
        'Każde ma `id` (numer kolejny) i `data` w JSON. Po zerwaniu wyślij `Last-Event-ID` (albo `?after=`).',
        'Serwer zamyka strumień po `run.finished`; gdy run.status to `awaiting_confirmation`, pokaż kartę',
        'potwierdzenia z `message` i po decyzji podłącz strumień ponownie. Komentarz `: ping` co 20 s.',
      ].join(' '),
      parameters: [q('after', 'Ostatnie odebrane id zdarzenia', { type: 'integer', minimum: 0 })],
      responses: {
        '200': { description: 'Strumień', content: { 'text/event-stream': {} } },
        ...e401,
        ...e404,
      },
    }),
  },
  '/assistant/runs/{id}/confirm': {
    parameters: [idParam],
    post: op('Zatwierdź albo odrzuć zmianę', {
      operationId: 'confirmAssistantRun',
      tags: [tag],
      description:
        'Odpowiedź na kartę potwierdzenia (usuwanie, posty na Tablicy, wiele zmian naraz). Gdy wszystkie karty mają decyzję, agent wraca do pracy.',
      requestBody: body('ConfirmAssistantRun'),
      responses: { ...ok(ref('AssistantRun')), ...e400, ...e401, ...e404, ...e409 },
    }),
  },
  '/assistant/runs/{id}/cancel': {
    parameters: [idParam],
    post: op('Zatrzymaj agenta', {
      operationId: 'cancelAssistantRun',
      tags: [tag],
      responses: { ...ok(ref('AssistantRun')), ...e401, ...e404 },
    }),
  },
  '/admin/assistant/settings': {
    get: op('Ustawienia Agenta AI', {
      operationId: 'getAssistantSettings',
      tags: [adminTag],
      responses: { ...ok(ref('AssistantSettings')), ...e401, ...e403 },
    }),
    put: op('Zapisz ustawienia Agenta AI', {
      operationId: 'updateAssistantSettings',
      tags: [adminTag],
      description:
        'Pusty `apiKey` zostawia zapisany klucz; `clearApiKey: true` go usuwa. Zmiana dostawcy usuwa klucz.',
      requestBody: body('UpdateAssistantSettings'),
      responses: { ...ok(ref('AssistantSettings')), ...e400, ...e401, ...e403 },
    }),
  },
  '/admin/assistant/test': {
    post: op('Testuj połączenie z dostawcą', {
      operationId: 'testAssistantConnection',
      tags: [adminTag],
      description: 'Bez treści: zapisane ustawienia. Z danymi połączenia: test przed zapisem.',
      requestBody: {
        required: false,
        content: { 'application/json': { schema: ref('AssistantConnection') } },
      },
      responses: { ...ok(ref('AssistantTestResult')), ...e400, ...e401, ...e403 },
    }),
  },
  '/admin/assistant/models': {
    post: op('Modele dostępne u dostawcy', {
      operationId: 'listAssistantModels',
      tags: [adminTag],
      requestBody: {
        required: false,
        content: { 'application/json': { schema: ref('AssistantConnection') } },
      },
      responses: { ...ok(ref('AssistantModels')), ...e400, ...e401, ...e403 },
    }),
  },
  '/admin/assistant/usage': {
    get: op('Zużycie Agenta AI', {
      operationId: 'getAssistantUsage',
      tags: [adminTag],
      description: 'Liczby i koszty; bez treści prywatnych rozmów.',
      parameters: [q('days', '1–366, domyślnie 30', { type: 'integer', minimum: 1, maximum: 366 })],
      responses: { ...ok(ref('AssistantAdminUsage')), ...e400, ...e401, ...e403 },
    }),
  },
  '/admin/assistant/runs': {
    get: op('Dziennik zapytań do agenta', {
      operationId: 'listAssistantRuns',
      tags: [adminTag],
      parameters: [
        q('before', 'Kursor: id ostatniego przebiegu z poprzedniej strony', uuid),
        q('limit', '1–100, domyślnie 50', { type: 'integer', minimum: 1, maximum: 100 }),
        q('status', 'Tylko w tym stanie', { type: 'string', enum: [...ASSISTANT_RUN_STATUSES] }),
        q('trigger', 'Rozmowy albo wzmianki', { type: 'string', enum: ['chat', 'mention'] }),
        q('errors', 'Tylko z błędem', { type: 'boolean' }),
      ],
      responses: { ...ok(arr(ref('AssistantAdminRun'))), ...e400, ...e401, ...e403 },
    }),
  },
  '/admin/assistant/runs/{id}': {
    parameters: [idParam],
    get: op('Szczegóły zapytania', {
      operationId: 'getAssistantRunDetail',
      tags: [adminTag],
      description:
        'Kroki i koszt. Argumenty narzędzi i treść odpowiedzi tylko przy wzmiankach (publicznych).',
      responses: { ...ok(ref('AssistantAdminRunDetail')), ...e401, ...e403, ...e404 },
    }),
  },
};

export const assistantUi: UiPart = { schemas, paths };
