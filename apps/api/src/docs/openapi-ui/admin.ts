import {
  AGENT_MODES,
  AGENT_SCOPE_MODES,
  createAgentSchema,
  createKeySchema,
  DIGEST_DELAYS_MIN,
  MAIL_DELIVERY_STATUSES,
  MAIL_KINDS,
  MAIL_PRESETS,
  MAIL_SECURITY,
  MAIL_SUPPRESSION_REASONS,
  MAIL_TEMPLATE_KINDS,
  mailSuppressionSchema,
  NOTIFICATION_TYPES,
  rotateKeySchema,
  updateAgentSchema,
  updateKeySchema,
  updateMailSettingsSchema,
  updateMailTemplateSchema,
  updateNotificationPolicySchema,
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

/** Kontrakt aplikacji (ADR-025). Administracja: agenci i klucze, poczta i polityka powiadomień. */

const int = (description?: string): Json => ({ type: 'integer', ...(description ? { description } : {}) });
const bool = (description?: string): Json => ({ type: 'boolean', ...(description ? { description } : {}) });
const uuid = str(undefined, { format: 'uuid' });
const pathParam = (name: string, schema: Json = uuid, description?: string) => ({
  name,
  in: 'path',
  required: true,
  ...(description ? { description } : {}),
  schema,
});

/** Zmiany administracyjne: z aplikacji wymagają DPoP i świeżego kodu TOTP (step-up). */
const WRITE = [{ appKey: [], session: [], dpop: [] }];
const STEP_UP =
  'Z aplikacji: DPoP i potwierdzenie kodem TOTP z ostatnich 10 minut; bez niego **401** `/problems/step-up-required` (wywołaj `POST /mobile/auth/step-up` i powtórz).';

const readErrors = {
  '401': problem('Brak sesji albo sesja wygasła'),
  '403': problem('Tylko administrator'),
};
const writeErrors = {
  '400': problem('Błąd walidacji (errors: lista pól)'),
  '401': problem('Brak sesji albo wymagany step-up (`/problems/step-up-required`)'),
  '403': problem('Tylko administrator'),
};
const notFound = { '404': problem('Nie znaleziono') };
const noContent = { '204': { description: 'Gotowe' } };

const read = (summary: string, tags: string[], operationId: string, responses: Json, extra: Json = {}) =>
  op(summary, { operationId, tags, ...extra, responses: { ...responses, ...readErrors } });
const write = (summary: string, tags: string[], operationId: string, responses: Json, extra: Json = {}) =>
  op(summary, {
    operationId,
    tags,
    security: WRITE,
    ...extra,
    description: extra.description ? `${extra.description} ${STEP_UP}` : STEP_UP,
    responses: { ...responses, ...writeErrors },
  });

const AGENTS = ['Administracja: agenci'];
const MAIL = ['Administracja: poczta'];
const POLICY = ['Administracja: powiadomienia'];

const schemas: Record<string, Json> = {
  // ---------- Agenci i klucze ----------
  AgentKey: obj({
    id: uuid,
    name: str(),
    prefix: str('Początek klucza do rozpoznania', { examples: ['ap_live_7Kq2'] }),
    status: str(undefined, { enum: ['active', 'expired', 'revoked'] }),
    createdAt: dateTime,
    expiresAt: nullable(dateTime),
    lastUsedAt: nullable(dateTime),
    revokedAt: nullable(dateTime),
    allowedIps: arr(str('Adres IP albo sieć CIDR; pusta lista = bez ograniczeń')),
    rotatedFromId: nullable(uuid),
  }),
  AdminAgentScope: obj({
    mode: str('all: wszystko; projects: wybrane projekty; lead: projekty lidera', {
      enum: [...AGENT_SCOPE_MODES],
    }),
    projects: arr(ref('ProjectRef')),
    lead: nullable(ref('PrincipalRef')),
    standalone: bool('Dostęp do zadań i notatek bez projektu'),
  }),
  AdminAgent: obj({
    id: uuid,
    name: str(),
    description: str(),
    avatarColor: str(),
    status: str(undefined, { enum: ['active', 'suspended'] }),
    owner: nullable(ref('PrincipalRef')),
    permissions: ref('Permissions'),
    scope: ref('AdminAgentScope'),
    mode: str('full: zapis od razu; draft: zmiany jako propozycje', { enum: [...AGENT_MODES] }),
    selfWebhooks: bool('Agent sam zarządza swoimi webhookami (API i MCP)'),
    pendingProposals: int('Propozycje czekające na akceptację'),
    keys: arr(ref('AgentKey')),
    lastSeenAt: nullable(dateTime),
    changes24h: int('Zmiany danych w ostatnich 24 h'),
    calls24h: int('Wywołania API (REST i MCP) w ostatnich 24 h'),
    errors24h: int('Błędy (status >= 400) w ostatnich 24 h'),
    webhooks: int(),
    failedDeliveries24h: int('Nieudane dostarczenia webhooków w ostatnich 24 h'),
    calls7d: arr(int('Wywołania dziennie z 7 dni, od najstarszego (ostatni = dziś)')),
    artifacts: int('Artefakty utworzone przez agenta (bez kosza)'),
    createdAt: dateTime,
  }),
  CreatedAdminAgent: obj({
    agent: ref('AdminAgent'),
    secret: str('Pełny klucz pierwszego klucza API: pokazywany tylko raz'),
  }),
  CreatedAgentKey: obj({
    key: ref('AgentKey'),
    secret: str('Pełny klucz: pokazywany tylko raz, w bazie jest tylko jego skrót'),
  }),
  RevokeAllAgentKeysResult: obj({ revoked: int('Liczba odwołanych kluczy') }),
  AgentUsage: obj({
    days: int(),
    calls: int(),
    errors: int(),
    changes: int(),
    series: arr(
      obj({
        at: { ...dateTime, description: 'Początek przedziału (godzina dla 1 dnia, dzień dla 7 i 30)' },
        calls: int(),
        errors: int(),
      }),
    ),
    byKey: arr(obj({ keyId: uuid, prefix: str(), name: str(), calls: int(), errors: int() })),
    recentErrors: arr(
      obj({
        at: dateTime,
        method: str(),
        path: str(),
        status: int(),
        detail: str(),
        keyPrefix: nullable(str()),
      }),
    ),
    webhooks: obj({ succeeded: int(), failed: int(), pending: int() }),
    errorsByClass: obj({ client: int('4xx'), server: int('5xx') }),
  }),
  AgentAuditPage: obj({
    items: arr(
      obj({
        seq: int(),
        type: str('agent.created, agent.updated, agent.key_rotated, webhook.created…'),
        at: dateTime,
        actor: nullable(ref('PrincipalRef')),
        data: { type: 'object', additionalProperties: true },
      }),
    ),
    nextBefore: nullable(int('Podaj jako ?before=, żeby dostać starsze; null: nie ma starszych')),
  }),
  CreateAgent: input(createAgentSchema),
  UpdateAgent: input(updateAgentSchema),
  CreateAgentKey: input(createKeySchema),
  UpdateAgentKey: input(updateKeySchema),
  RotateAgentKey: input(rotateKeySchema),

  // ---------- Poczta ----------
  MailSettings: obj({
    preset: str('env: SMTP_URL i MAIL_FROM ze zmiennych środowiska', { enum: [...MAIL_PRESETS] }),
    host: nullable(str()),
    port: nullable(int()),
    security: str(undefined, { enum: [...MAIL_SECURITY] }),
    username: nullable(str()),
    hasPassword: bool('Czy hasło jest zapisane (samo hasło nigdy nie wraca)'),
    fromName: str(),
    fromAddress: str(),
    replyTo: nullable(str()),
    dailyLimit: int('0 = bez limitu'),
    footer: nullable(str()),
    webhookUrl: nullable(str('Adres do wklejenia u dostawcy (null, gdy dostawca nie wysyła zwrotów)')),
    lastTestAt: nullable(dateTime),
    lastTestOk: nullable(bool()),
    lastError: nullable(str()),
    updatedAt: nullable(dateTime),
  }),
  MailOverview: obj({
    settings: ref('MailSettings'),
    sentToday: int('Wysłane dziś (strefa Europe/Warsaw)'),
    last7Days: obj({ sent: int(), problems: int(), queued: int() }),
    suppressions: int(),
  }),
  MailDns: obj({
    domain: str(),
    spf: str(undefined, { enum: ['ok', 'missing', 'unknown'] }),
    dkim: str(undefined, { enum: ['ok', 'missing', 'unknown'] }),
    dmarc: str(undefined, { enum: ['ok', 'missing', 'unknown'] }),
  }),
  MailTestResult: obj({
    ok: bool(),
    error: nullable(str()),
    ms: int(),
    settings: ref('MailSettings'),
  }),
  MailDelivery: obj({
    id: uuid,
    kind: str(undefined, { enum: [...MAIL_KINDS] }),
    to: str(),
    subject: str(),
    status: str(undefined, { enum: [...MAIL_DELIVERY_STATUSES] }),
    attempts: int(),
    providerId: nullable(str()),
    error: nullable(str()),
    createdAt: dateTime,
    sentAt: nullable(dateTime),
    eventAt: nullable(dateTime),
    canRetry: bool('Nieudana wiadomość, której treść jeszcze przechowujemy'),
  }),
  MailDeliveryPage: obj({
    items: arr(ref('MailDelivery')),
    nextBefore: nullable(str('Podaj jako ?before=, żeby dostać starsze')),
  }),
  MailSuppression: obj({
    email: str(),
    reason: str(undefined, { enum: [...MAIL_SUPPRESSION_REASONS] }),
    detail: nullable(str()),
    createdAt: dateTime,
  }),
  MailTemplates: obj({
    templates: arr(
      obj({
        kind: str(undefined, { enum: [...MAIL_TEMPLATE_KINDS] }),
        subject: str(),
        body: str(),
        custom: bool('false: domyślna treść'),
        updatedAt: nullable(dateTime),
      }),
    ),
    footer: nullable(str()),
  }),
  UpdateMailSettings: input(updateMailSettingsSchema),
  AddMailSuppression: input(mailSuppressionSchema),
  UpdateMailTemplate: input(updateMailTemplateSchema),

  // ---------- Zasady powiadomień ----------
  NotificationPolicy: obj({
    channels: obj(
      Object.fromEntries(
        NOTIFICATION_TYPES.map((t) => [
          t,
          obj({
            email: bool('Domyślnie włączone'),
            push: bool(),
            locked: bool('Obowiązkowe: osoba nie może zmienić'),
          }),
        ]),
      ),
    ),
    digestDelayMin: int(`Jedna z wartości: ${DIGEST_DELAYS_MIN.join(', ')}`),
    quietHours: nullable(obj({ start: str('GG:MM'), end: str('GG:MM') })),
    timeZone: str(),
    updatedAt: nullable(dateTime),
  }),
  UpdateNotificationPolicy: input(updateNotificationPolicySchema),
};

const agentId = pathParam('id', uuid, 'Identyfikator agenta');
const keyId = pathParam('keyId', uuid, 'Identyfikator klucza');
const templateKind = pathParam('kind', str(undefined, { enum: [...MAIL_TEMPLATE_KINDS] }));

const paths: Record<string, Json> = {
  // ---------- Agenci i klucze ----------
  '/agents': {
    get: read('Lista agentów', AGENTS, 'listAgents', ok(arr(ref('AdminAgent')))),
    post: write(
      'Utwórz agenta z pierwszym kluczem API',
      AGENTS,
      'createAgent',
      ok(ref('CreatedAdminAgent'), 'Utworzono', '201'),
      {
        requestBody: body('CreateAgent'),
      },
    ),
  },
  '/agents/{id}': {
    parameters: [agentId],
    get: read('Agent', AGENTS, 'getAgent', { ...ok(ref('AdminAgent')), ...notFound }),
    patch: write(
      'Zmień agenta (nazwa, właściciel, status, uprawnienia, zakres, tryb)',
      AGENTS,
      'updateAgent',
      {
        ...ok(ref('AdminAgent')),
        ...notFound,
      },
      { requestBody: body('UpdateAgent') },
    ),
  },
  '/agents/{id}/keys': {
    parameters: [agentId],
    post: write(
      'Wystaw nowy klucz API',
      AGENTS,
      'createAgentKey',
      {
        ...ok(ref('CreatedAgentKey'), 'Utworzono', '201'),
        ...notFound,
      },
      { requestBody: body('CreateAgentKey') },
    ),
  },
  '/agents/{id}/keys/{keyId}': {
    parameters: [agentId, keyId],
    patch: write(
      'Zmień nazwę klucza albo dozwolone adresy IP',
      AGENTS,
      'updateAgentKey',
      {
        ...ok(ref('AdminAgent')),
        ...notFound,
      },
      { requestBody: body('UpdateAgentKey') },
    ),
    delete: write('Odwołaj klucz', AGENTS, 'deleteAgentKey', { ...noContent, ...notFound }),
  },
  '/agents/{id}/keys/{keyId}/rotate': {
    parameters: [agentId, keyId],
    post: write(
      'Obróć klucz: nowy klucz, stary działa przez okres przejściowy',
      AGENTS,
      'rotateAgentKey',
      {
        ...ok(ref('CreatedAgentKey'), 'Utworzono nowy klucz', '201'),
        ...notFound,
      },
      { requestBody: body('RotateAgentKey') },
    ),
  },
  '/agents/{id}/keys/revoke-all': {
    parameters: [agentId],
    post: write('Odwołaj wszystkie klucze agenta', AGENTS, 'revokeAllAgentKeys', {
      ...ok(ref('RevokeAllAgentKeysResult')),
      ...notFound,
    }),
  },
  '/agents/{id}/usage': {
    parameters: [agentId],
    get: read(
      'Użycie API agenta',
      AGENTS,
      'getAgentUsage',
      { ...ok(ref('AgentUsage')), ...notFound },
      {
        parameters: [
          q('days', 'Okres: 1, 7 albo 30 dni (domyślnie 1)', {
            type: 'integer',
            enum: [1, 7, 30],
            default: 1,
          }),
        ],
      },
    ),
  },
  '/agents/{id}/audit': {
    parameters: [agentId],
    get: read(
      'Historia zmian konfiguracji agenta, od najnowszej',
      AGENTS,
      'getAgentAudit',
      {
        ...ok(ref('AgentAuditPage')),
        ...notFound,
      },
      {
        parameters: [
          q('before', 'Kursor: nextBefore z poprzedniej strony', { type: 'integer', minimum: 1 }),
          q('limit', 'Najwyżej 100 (domyślnie 30)', {
            type: 'integer',
            minimum: 1,
            maximum: 100,
            default: 30,
          }),
        ],
      },
    ),
  },
  '/agents/{id}/permissions': {
    parameters: [agentId],
    get: read(
      'Uprawnienia i możliwości agenta (jak GET /me/permissions)',
      AGENTS,
      'getAgentPermissions',
      {
        ...ok(ref('PermissionsReport')),
        ...notFound,
      },
      {
        parameters: [
          q('check', 'zasób:akcja, np. tasks:update, artifacts:create'),
          q('object', 'Klucz obiektu: WEB, WEB-12, T-3, N-8, D-4, A-5'),
        ],
      },
    ),
  },

  // ---------- Poczta ----------
  '/admin/mail/overview': {
    get: read(
      'Poczta: ustawienia, wysyłki dziś i z 7 dni, blokady',
      MAIL,
      'getMailOverview',
      ok(ref('MailOverview')),
    ),
  },
  '/admin/mail/settings': {
    get: read('Ustawienia dostawcy poczty', MAIL, 'getMailSettings', ok(ref('MailSettings'))),
    put: write('Zapisz ustawienia dostawcy poczty', MAIL, 'putMailSettings', ok(ref('MailSettings')), {
      description: 'Hasło SMTP jest szyfrowane w bazie i nigdy nie wraca; `password: null` usuwa zapisane.',
      requestBody: body('UpdateMailSettings'),
    }),
  },
  '/admin/mail/dns': {
    get: read('SPF, DKIM i DMARC domeny nadawcy', MAIL, 'getMailDns', ok(ref('MailDns'))),
  },
  '/admin/mail/test': {
    post: write(
      'Wyślij wiadomość testową na adres administratora',
      MAIL,
      'sendTestMail',
      ok(ref('MailTestResult')),
    ),
  },
  '/admin/mail/deliveries': {
    get: read('Dziennik wysyłek, od najnowszej', MAIL, 'listMailDeliveries', ok(ref('MailDeliveryPage')), {
      parameters: [
        q('status', 'Status wysyłki', str(undefined, { enum: [...MAIL_DELIVERY_STATUSES] })),
        q(
          'filter',
          'problem = failed, suppressed, bounced, complained',
          str(undefined, { enum: ['all', 'problem', 'queued'] }),
        ),
        q('kind', 'Rodzaj wiadomości', str(undefined, { enum: [...MAIL_KINDS] })),
        q('q', 'Szukaj w adresie i temacie', { type: 'string', maxLength: 200 }),
        q('before', 'Kursor: nextBefore z poprzedniej strony', uuid),
        q('limit', 'Najwyżej 100 (domyślnie 50)', { type: 'integer', minimum: 1, maximum: 100 }),
      ],
    }),
  },
  '/admin/mail/deliveries/{id}/retry': {
    parameters: [pathParam('id', uuid, 'Identyfikator wysyłki')],
    post: write('Ponów nieudaną wysyłkę', MAIL, 'retryMailDelivery', {
      ...ok(ref('MailDelivery')),
      ...notFound,
    }),
  },
  '/admin/mail/suppressions': {
    get: read('Zablokowane adresy', MAIL, 'listMailSuppressions', ok(arr(ref('MailSuppression')))),
    post: write(
      'Zablokuj adres',
      MAIL,
      'addMailSuppression',
      ok(arr(ref('MailSuppression')), 'Lista blokad po zmianie'),
      {
        description: 'Adres już zablokowany: 400.',
        requestBody: body('AddMailSuppression'),
      },
    ),
  },
  '/admin/mail/suppressions/{email}': {
    parameters: [pathParam('email', str(undefined, { format: 'email' }), 'Zablokowany adres')],
    delete: write('Odblokuj adres', MAIL, 'removeMailSuppression', {
      ...ok(arr(ref('MailSuppression')), 'Lista blokad po zmianie'),
      ...notFound,
    }),
  },
  '/admin/mail/templates': {
    get: read('Szablony wiadomości', MAIL, 'listMailTemplates', ok(ref('MailTemplates'))),
  },
  '/admin/mail/templates/{kind}': {
    parameters: [templateKind],
    put: write(
      'Zapisz własny szablon',
      MAIL,
      'putMailTemplate',
      { ...ok(ref('MailTemplates')), ...notFound },
      {
        requestBody: body('UpdateMailTemplate'),
      },
    ),
    delete: write('Przywróć domyślny szablon', MAIL, 'resetMailTemplate', {
      ...ok(ref('MailTemplates')),
      ...notFound,
    }),
  },

  // ---------- Zasady powiadomień ----------
  '/admin/notifications/policy': {
    get: read(
      'Zasady powiadomień organizacji',
      POLICY,
      'getNotificationPolicy',
      ok(ref('NotificationPolicy')),
    ),
    put: write(
      'Zapisz zasady powiadomień organizacji',
      POLICY,
      'putNotificationPolicy',
      ok(ref('NotificationPolicy')),
      {
        requestBody: body('UpdateNotificationPolicy'),
      },
    ),
  },
};

export const adminUi: UiPart = { schemas, paths };
