import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from './uuid';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
/** Wektor wyszukiwania pełnotekstowego (ADR-005), kolumna generowana przez Postgresa. */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const principalKind = pgEnum('principal_kind', ['user', 'agent']);
export const userRole = pgEnum('user_role', ['admin', 'member', 'viewer']);
export const userStatus = pgEnum('user_status', ['active', 'disabled']);

/** Wspólny aktor: człowiek albo agent. Audyt, przypisania i komentarze wskazują na principal. */
export const principals = pgTable('principals', {
  id: uuid('id').primaryKey().$defaultFn(uuidv7),
  kind: principalKind('kind').notNull(),
  displayName: text('display_name').notNull(),
  avatarColor: text('avatar_color').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => principals.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: userRole('role').notNull().default('member'),
    status: userStatus('status').notNull().default('active'),
    lastLoginAt: ts('last_login_at'),
    /** Powiadomienia e-mail (zbiorcze, o nieprzeczytanych w aplikacji). */
    notifyEmail: boolean('notify_email').notNull().default(true),
    /** Typy powiadomień w e-mailu zbiorczym wybrane przez osobę; null = domyślne z notification_policy. */
    emailTypes: text('email_types').array(),
    /** Hasło tymczasowe od administratora: przed pracą w aplikacji trzeba ustawić własne. */
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    /** Sekret TOTP zaszyfrowany AES-256-GCM (klucz z API_KEY_PEPPER); null = weryfikacja dwuetapowa niewłączona. */
    totpSecretEnc: text('totp_secret_enc'),
    totpEnabledAt: ts('totp_enabled_at'),
    /** Ostatni przyjęty krok czasu TOTP: ten sam kod nie zadziała drugi raz. */
    totpLastStep: integer('totp_last_step'),
    /** Konto pokazowe (ADR-026): logowanie bez TOTP, gdy serwer ma DEMO_ACCOUNTS=true. Nigdy dla administratora. */
    demo: boolean('demo').notNull().default(false),
    /** Konto usunięte przez właściciela (ADR-027): dane osobowe zanonimizowane, logowanie niemożliwe. */
    deletedAt: ts('deleted_at'),
    /** Pulpit: ostatnie otwarcie (przesuwane przy każdym) i koniec poprzedniej wizyty („Co się zmieniło od…”). */
    dashboardVisitAt: ts('dashboard_visit_at'),
    dashboardSeenAt: ts('dashboard_seen_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`)],
);

/** Jednorazowe kody zapasowe do logowania bez aplikacji uwierzytelniającej (HMAC, nie jawny tekst). */
export const recoveryCodes = pgTable(
  'recovery_codes',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: ts('used_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('recovery_codes_user_hash_uq').on(t.userId, t.codeHash)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [uniqueIndex('sessions_token_hash_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    email: text('email').notNull(),
    role: userRole('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    invitedBy: uuid('invited_by').references(() => principals.id, { onDelete: 'set null' }),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    revokedAt: ts('revoked_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('invitations_token_hash_uq').on(t.tokenHash),
    index('invitations_email_idx').on(sql`lower(${t.email})`),
  ],
);

export const passwordResets = pgTable(
  'password_resets',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('password_resets_token_hash_uq').on(t.tokenHash)],
);

/** Audit log, a od fazy 4 także outbox zdarzeń. seq daje kursor dla agentów. */
export const events = pgTable(
  'events',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    type: text('type').notNull(),
    actorId: uuid('actor_id').references(() => principals.id, { onDelete: 'set null' }),
    objectType: text('object_type').notNull(),
    objectId: text('object_id').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    /** Projekt, którego dotyczy zdarzenie (null: obiekt bez projektu albo zdarzenie administracyjne). */
    projectId: uuid('project_id'),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [
    index('events_object_idx').on(t.objectType, t.objectId),
    index('events_at_idx').on(t.at),
    index('events_project_idx').on(t.projectId),
    index('events_actor_idx').on(t.actorId, t.at),
  ],
);

// ---------- Faza 2: projekty, zadania, notatki, załączniki ----------

export const projectStatus = pgEnum('project_status', ['active', 'archived']);
export const taskStatus = pgEnum('task_status', ['todo', 'in_progress', 'in_review', 'done']);
export const taskPriority = pgEnum('task_priority', ['low', 'medium', 'high']);
export const attachmentOwner = pgEnum('attachment_owner', ['project', 'task', 'note']);

const actorCols = () => ({
  createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
  updatedBy: uuid('updated_by').references(() => principals.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  /** Kosz: ustawione = obiekt usunięty miękko, do przywrócenia przez 30 dni. */
  deletedAt: ts('deleted_at'),
  deletedBy: uuid('deleted_by').references(() => principals.id, { onDelete: 'set null' }),
});

/** Liczniki kluczy biznesowych: project:<id> dla WEB-1…, "task" dla T-1…, "note" dla N-1…, "diagram" dla D-1… */
export const counters = pgTable('counters', {
  scope: text('scope').primaryKey(),
  value: integer('value').notNull().default(0),
});

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    key: text('key').notNull(),
    name: text('name').notNull(),
    descriptionMd: text('description_md').notNull().default(''),
    leadId: uuid('lead_id').references(() => principals.id, { onDelete: 'set null' }),
    status: projectStatus('status').notNull().default('active'),
    ...actorCols(),
  },
  (t) => [uniqueIndex('projects_key_uq').on(t.key)],
);

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    principalId: uuid('principal_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    addedAt: ts('added_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.principalId] })],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    key: text('key').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    descriptionMd: text('description_md').notNull().default(''),
    status: taskStatus('status').notNull().default('todo'),
    priority: taskPriority('priority').notNull().default('medium'),
    assigneeId: uuid('assignee_id').references(() => principals.id, { onDelete: 'set null' }),
    dueDate: date('due_date', { mode: 'string' }),
    /** Kolejność w kolumnie tablicy (ułamkowa, wstawianie między sąsiadami bez przenumerowania). */
    position: doublePrecision('position').notNull().default(0),
    /** Zadanie nadrzędne (podzadania mają jeden poziom, ten sam projekt co rodzic). */
    parentId: uuid('parent_id').references((): AnyPgColumn => tasks.id, { onDelete: 'set null' }),
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(key, '') || ' ' || coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(description_md, '')), 'B')`,
    ),
    ...actorCols(),
  },
  (t) => [
    uniqueIndex('tasks_key_uq').on(t.key),
    index('tasks_project_status_idx').on(t.projectId, t.status, t.position),
    index('tasks_assignee_idx').on(t.assigneeId),
    index('tasks_parent_idx').on(t.parentId),
    index('tasks_due_idx').on(t.dueDate),
    index('tasks_search_idx').using('gin', t.search),
    index('tasks_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
  ],
);

export const notes = pgTable(
  'notes',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    key: text('key').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    bodyMd: text('body_md').notNull().default(''),
    pinned: boolean('pinned').notNull().default(false),
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(key, '') || ' ' || coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(body_md, '')), 'B')`,
    ),
    ...actorCols(),
  },
  (t) => [
    uniqueIndex('notes_key_uq').on(t.key),
    index('notes_project_idx').on(t.projectId),
    index('notes_search_idx').using('gin', t.search),
    index('notes_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
  ],
);

/** Diagram (ADR-017): dokument JSON z węzłami i krawędziami, wersjonowany licznikiem. */
export const diagrams = pgTable(
  'diagrams',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    key: text('key').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** DiagramDoc z @ap/shared, walidowany przy każdym zapisie. */
    doc: jsonb('doc').$type<Record<string, unknown>>().notNull(),
    /** Rośnie o 1 przy każdej zmianie dokumentu; podstawa blokady optymistycznej (baseVersion). */
    version: integer('version').notNull().default(1),
    nodeCount: integer('node_count').notNull().default(0),
    edgeCount: integer('edge_count').notNull().default(0),
    /** Etykiety węzłów i krawędzi do wyszukiwania. */
    labelsText: text('labels_text').notNull().default(''),
    pinned: boolean('pinned').notNull().default(false),
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(key, '') || ' ' || coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(description, '') || ' ' || coalesce(labels_text, '')), 'B')`,
    ),
    ...actorCols(),
  },
  (t) => [
    uniqueIndex('diagrams_key_uq').on(t.key),
    index('diagrams_project_idx').on(t.projectId),
    index('diagrams_search_idx').using('gin', t.search),
    index('diagrams_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
  ],
);

/** Artefakt (ADR-019): strona HTML z wynikiem pracy agenta, wersjonowana; widoczna dla wszystkich ludzi. */
export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    key: text('key').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'restrict' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** Numer bieżącej wersji (artifact_versions.version). */
    version: integer('version').notNull().default(1),
    /** Rozmiar HTML bieżącej wersji w bajtach. */
    size: integer('size').notNull().default(0),
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(key, '') || ' ' || coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(description, '')), 'B')`,
    ),
    ...actorCols(),
  },
  (t) => [
    uniqueIndex('artifacts_key_uq').on(t.key),
    index('artifacts_project_idx').on(t.projectId),
    index('artifacts_task_idx').on(t.taskId),
    index('artifacts_created_by_idx').on(t.createdBy),
    index('artifacts_search_idx').using('gin', t.search),
    index('artifacts_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
  ],
);

export const artifactVersions = pgTable(
  'artifact_versions',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    artifactId: uuid('artifact_id')
      .notNull()
      .references(() => artifacts.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    html: text('html').notNull(),
    size: integer('size').notNull(),
    createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('artifact_versions_uq').on(t.artifactId, t.version)],
);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    ownerType: attachmentOwner('owner_type').notNull(),
    ownerId: uuid('owner_id').notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    storageKey: text('storage_key').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    deletedAt: ts('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => principals.id, { onDelete: 'set null' }),
  },
  (t) => [index('attachments_owner_idx').on(t.ownerType, t.ownerId)],
);

// ---------- Faza 3: agenci, klucze API, idempotencja ----------

export const agentStatus = pgEnum('agent_status', ['active', 'suspended']);
export const agentScopeMode = pgEnum('agent_scope_mode', ['all', 'projects', 'lead']);
/** full: zapisuje bezpośrednio; draft: zmiany trafiają jako propozycje do akceptacji (faza 5). */
export const agentMode = pgEnum('agent_mode', ['full', 'draft']);

/** Macierz uprawnień: typ obiektu → dozwolone akcje (read/create/update/delete). */
export type AgentPermissionsJson = Record<string, string[]>;

/** Agent: osobna tożsamość (principal kind=agent) z właścicielem, uprawnieniami i zakresem. */
export const agents = pgTable('agents', {
  id: uuid('id')
    .primaryKey()
    .references(() => principals.id, { onDelete: 'cascade' }),
  description: text('description').notNull().default(''),
  ownerId: uuid('owner_id').references(() => principals.id, { onDelete: 'set null' }),
  status: agentStatus('status').notNull().default('active'),
  permissions: jsonb('permissions').$type<AgentPermissionsJson>().notNull(),
  scopeMode: agentScopeMode('scope_mode').notNull().default('projects'),
  /** Dla scope_mode=lead: agent widzi projekty, których liderem jest ta osoba. */
  scopeLeadId: uuid('scope_lead_id').references(() => principals.id, { onDelete: 'set null' }),
  /** Dostęp do zadań i notatek bez projektu. */
  includeStandalone: boolean('include_standalone').notNull().default(true),
  mode: agentMode('mode').notNull().default('full'),
  /** Agent sam zakłada i zmienia swoje webhooki (API i MCP); wyłączone: tylko administrator. */
  selfWebhooks: boolean('self_webhooks').notNull().default(true),
  /** Wbudowany Agent AI (ADR-029): jeden, bez kluczy API, działa w imieniu osób. */
  builtin: boolean('builtin').notNull().default(false),
  lastSeenAt: ts('last_seen_at'),
  createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** Projekty w zakresie agenta (scope_mode=projects). */
export const agentProjects = pgTable(
  'agent_projects',
  {
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.projectId] })],
);

/** Klucz API: w bazie tylko HMAC-SHA256 sekretu z pieprzem z konfiguracji. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default(''),
    prefix: text('prefix').notNull(),
    secretHash: text('secret_hash').notNull(),
    expiresAt: ts('expires_at'),
    revokedAt: ts('revoked_at'),
    lastUsedAt: ts('last_used_at'),
    /** Dozwolone adresy IP / sieci CIDR; pusta lista = bez ograniczeń. */
    allowedIps: text('allowed_ips').array().notNull().default(sql`'{}'::text[]`),
    /** Klucz, który ten zastąpił przy rotacji. */
    rotatedFromId: uuid('rotated_from_id'),
    /** Kiedy wysłano przypomnienie o wygasaniu (raz na klucz). */
    expiryNotifiedAt: ts('expiry_notified_at'),
    createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('api_keys_secret_hash_uq').on(t.secretHash), index('api_keys_agent_idx').on(t.agentId)],
);

/** Idempotency-Key: zapamiętana odpowiedź na ponowione żądanie (24 h). */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    principalId: uuid('principal_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    /** null = żądanie w toku. */
    status: integer('status'),
    response: jsonb('response'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.principalId, t.key] })],
);

// ---------- Faza 4: outbox, webhooki, użycie API ----------

/** Pozycja dispatchera w dzienniku zdarzeń (outbox): ostatnie rozesłane zdarzenie. */
export const dispatchState = pgTable('dispatch_state', {
  name: text('name').primaryKey(),
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** Webhook agenta: zdarzenia z jego zakresu wysyłane POST-em z podpisem HMAC. */
export const webhooks = pgTable(
  'webhooks',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    description: text('description').notNull().default(''),
    /** Sekret podpisu zaszyfrowany AES-256-GCM (potrzebny w jawnej postaci do HMAC). */
    secretEnc: text('secret_enc').notNull(),
    /** Typy zdarzeń; pusta lista = wszystkie. */
    eventTypes: text('event_types').array().notNull().default(sql`'{}'::text[]`),
    /** Projekty; pusta lista = cały zakres agenta (także obiekty bez projektu). */
    projectIds: uuid('project_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Czy wysyłać zmiany zrobione przez samego agenta. */
    includeOwn: boolean('include_own').notNull().default(false),
    active: boolean('active').notNull().default(true),
    disabledReason: text('disabled_reason'),
    /** Kolejne dostarczenia, które wyczerpały ponowienia; po progu webhook się wyłącza. */
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('webhooks_agent_idx').on(t.agentId)],
);

export const deliveryStatus = pgEnum('delivery_status', ['pending', 'succeeded', 'failed']);

/** Log dostarczeń: jedno dostarczenie na (webhook, zdarzenie), z historią prób. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    webhookId: uuid('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    /** null dla pingu testowego i powiadomień. */
    eventSeq: bigint('event_seq', { mode: 'number' }),
    /** Powiadomienie agenta (typy notification.*). */
    notificationId: uuid('notification_id').references(() => notifications.id, { onDelete: 'set null' }),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: deliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    /** Numer serii prób (ręczne ponowienie zaczyna nową serię i nowe zadanie w kolejce). */
    round: integer('round').notNull().default(0),
    responseStatus: integer('response_status'),
    error: text('error'),
    durationMs: integer('duration_ms'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastAttemptAt: ts('last_attempt_at'),
    nextAttemptAt: ts('next_attempt_at'),
    deliveredAt: ts('delivered_at'),
    /** Kiedy dodano zadanie do kolejki; null = czeka na dispatcher (outbox powiadomień). */
    queuedAt: ts('queued_at'),
  },
  (t) => [
    uniqueIndex('webhook_deliveries_event_uq')
      .on(t.webhookId, t.eventSeq)
      .where(sql`${t.eventSeq} is not null`),
    uniqueIndex('webhook_deliveries_notification_uq')
      .on(t.webhookId, t.notificationId)
      .where(sql`${t.notificationId} is not null`),
    index('webhook_deliveries_unqueued_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'pending' and ${t.queuedAt} is null`),
    index('webhook_deliveries_webhook_idx').on(t.webhookId, t.createdAt),
    index('webhook_deliveries_pending_idx').on(t.status).where(sql`${t.status} = 'pending'`),
  ],
);

/** Wywołania API agenta w podziale na klucz i godzinę (dashboard agenta). */
export const apiUsage = pgTable(
  'api_usage',
  {
    keyId: uuid('key_id')
      .notNull()
      .references(() => apiKeys.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    hour: ts('hour').notNull(),
    calls: integer('calls').notNull().default(0),
    errors: integer('errors').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.hour] }), index('api_usage_agent_idx').on(t.agentId, t.hour)],
);

/** Ostatnie błędy wywołań agenta (status >= 400), przechowywane 14 dni. */
export const apiErrors = pgTable(
  'api_errors',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    keyId: uuid('key_id').references(() => apiKeys.id, { onDelete: 'set null' }),
    method: text('method').notNull(),
    path: text('path').notNull(),
    status: integer('status').notNull(),
    detail: text('detail').notNull().default(''),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [index('api_errors_agent_idx').on(t.agentId, t.at)],
);

// ---------- Faza 5: współpraca ----------

/** Etykiety zadań: wspólny słownik, tworzone przy pierwszym użyciu. */
export const labels = pgTable(
  'labels',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    name: text('name').notNull(),
    color: text('color').notNull(),
    createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('labels_name_lower_uq').on(sql`lower(${t.name})`)],
);

export const taskLabels = pgTable(
  'task_labels',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    labelId: uuid('label_id')
      .notNull()
      .references(() => labels.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.labelId] }), index('task_labels_label_idx').on(t.labelId)],
);

export const commentTarget = pgEnum('comment_target', ['task', 'note', 'diagram', 'project']);

/** Komentarz pod zadaniem albo notatką; autorem może być człowiek albo agent. */
export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    targetType: commentTarget('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    bodyMd: text('body_md').notNull(),
    /** Rozpoznane @wzmianki (principal id). */
    mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
    authorId: uuid('author_id').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    editedAt: ts('edited_at'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('comments_target_idx').on(t.targetType, t.targetId, t.createdAt)],
);

/** Powiadomienie dla osoby albo agenta (agent czyta je przez API / MCP). */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    /** mention | assigned | comment | proposal | proposal_decided */
    type: text('type').notNull(),
    actorId: uuid('actor_id').references(() => principals.id, { onDelete: 'set null' }),
    objectType: text('object_type').notNull(),
    objectId: text('object_id').notNull(),
    objectKey: text('object_key'),
    title: text('title').notNull(),
    excerpt: text('excerpt').notNull().default(''),
    projectId: uuid('project_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    readAt: ts('read_at'),
    /** Kiedy ujęto w e-mailu zbiorczym (null = jeszcze nie). */
    emailedAt: ts('emailed_at'),
  },
  (t) => [
    index('notifications_recipient_idx').on(t.recipientId, t.createdAt),
    index('notifications_unread_idx').on(t.recipientId).where(sql`${t.readAt} is null`),
  ],
);

/** Zapisany filtr listy zadań, prywatny dla właściciela. */
export const savedFilters = pgTable(
  'saved_filters',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    query: jsonb('query').$type<Record<string, string>>().notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('saved_filters_owner_name_uq').on(t.ownerId, sql`lower(${t.name})`)],
);

export const revisionObject = pgEnum('revision_object', ['project', 'task', 'note', 'diagram']);

/** Wersja tytułu i treści (opis zadania / projektu, treść notatki) po zmianie. */
export const revisions = pgTable(
  'revisions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    objectType: revisionObject('object_type').notNull(),
    objectId: uuid('object_id').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    actorId: uuid('actor_id').references(() => principals.id, { onDelete: 'set null' }),
    /** Zdarzenie, które utworzyło wersję (null: wersja bazowa sprzed historii). */
    eventSeq: bigint('event_seq', { mode: 'number' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('revisions_object_idx').on(t.objectType, t.objectId, t.id),
    index('revisions_event_idx').on(t.eventSeq),
  ],
);

export const changeRequestStatus = pgEnum('change_request_status', [
  'pending',
  'accepted',
  'rejected',
  'failed',
]);
export const changeRequestAction = pgEnum('change_request_action', ['create', 'update', 'delete']);

/** Propozycja zmiany agenta w trybie draft: czeka na akceptację człowieka (ADR-011). */
export const changeRequests = pgTable(
  'change_requests',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    action: changeRequestAction('action').notNull(),
    objectType: revisionObject('object_type').notNull(),
    /** Obiekt zmieniany/usuwany (null przy tworzeniu). */
    objectId: uuid('object_id'),
    objectKey: text('object_key'),
    projectId: uuid('project_id'),
    /** Wejście jak dla REST (po walidacji). */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** Wartości zmienianych pól w chwili propozycji (do porównania i wykrycia konfliktu). */
    base: jsonb('base').$type<Record<string, unknown>>().notNull().default({}),
    summary: text('summary').notNull(),
    status: changeRequestStatus('status').notNull().default('pending'),
    decidedBy: uuid('decided_by').references(() => principals.id, { onDelete: 'set null' }),
    decidedAt: ts('decided_at'),
    reason: text('reason'),
    /** Klucz obiektu po akceptacji (np. utworzone zadanie). */
    resultKey: text('result_key'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('change_requests_status_idx').on(t.status, t.createdAt),
    index('change_requests_agent_idx').on(t.agentId, t.createdAt),
    index('change_requests_object_idx').on(t.objectId),
  ],
);

// ---------------------------------------------------------------------------------------------------------
// Aplikacja mobilna (ADR-022)

export const pushContentMode = pgEnum('push_content_mode', ['private', 'title', 'full']);
/** Droga powiadomień: bezpośrednio do APNs kluczem .p8 albo przez przekaźnik push wydawcy (ADR-031). */
export const pushMode = pgEnum('push_mode', ['direct', 'relay']);

/** Klucz aplikacji mobilnej: bramka do instancji, w bazie tylko HMAC-SHA256 sekretu z pieprzem. */
export const appKeys = pgTable(
  'app_keys',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    secretHash: text('secret_hash').notNull(),
    expiresAt: ts('expires_at'),
    revokedAt: ts('revoked_at'),
    /** Po rotacji: do kiedy stary klucz jeszcze działa. */
    graceUntil: ts('grace_until'),
    /** Klucz, który ten zastąpił przy rotacji. */
    rotatedFromId: uuid('rotated_from_id').references((): AnyPgColumn => appKeys.id, {
      onDelete: 'set null',
    }),
    lastUsedAt: ts('last_used_at'),
    createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('app_keys_secret_hash_uq').on(t.secretHash)],
);

/** Zasady aplikacji mobilnej: jeden wiersz (id = 1), tworzony przy pierwszym odczycie. */
export const mobileSettings = pgTable('mobile_settings', {
  id: integer('id').primaryKey().default(1),
  /** Stały identyfikator instancji: aplikacja ostrzega, gdy pod zapisanym adresem odpowiada inny serwer. */
  instanceId: uuid('instance_id').notNull().$defaultFn(uuidv7),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  minAppVersion: text('min_app_version').notNull().default('1.0.0'),
  idleDays: integer('idle_days').notNull().default(30),
  /** 0 = bez bezwzględnego limitu sesji. */
  maxDays: integer('max_days').notNull().default(180),
  requireBiometric: boolean('require_biometric').notNull().default(true),
  requireAttest: boolean('require_attest').notNull().default(false),
  /** Identyfikator aplikacji Apple (Team ID.Bundle ID): App Attest sprawdza, że to ta aplikacja. */
  appId: text('app_id'),
  pushContentMode: pushContentMode('push_content_mode').notNull().default('private'),
  pinnedSpki: text('pinned_spki').array().notNull().default(sql`'{}'::text[]`),
  /** Klucz APNs (.p8) zaszyfrowany AES-256-GCM kluczem z API_KEY_PEPPER; nigdy nie wraca w API. */
  apnsKeyEnc: text('apns_key_enc'),
  apnsKeyId: text('apns_key_id'),
  apnsTeamId: text('apns_team_id'),
  apnsBundleId: text('apns_bundle_id'),
  apnsUpdatedAt: ts('apns_updated_at'),
  apnsLastTestAt: ts('apns_last_test_at'),
  apnsLastTestOk: boolean('apns_last_test_ok'),
  apnsLastError: text('apns_last_error'),
  /** Aktywna droga wysyłki; domyślnie jak przed ADR-031 (bezpośrednio, kluczem .p8). */
  pushMode: pushMode('push_mode').notNull().default('direct'),
  /** Przekaźnik push (agents-project-push-api): adres i klucz ap_rly_ zaszyfrowany jak klucz .p8. */
  pushRelayUrl: text('push_relay_url'),
  pushRelayKeyEnc: text('push_relay_key_enc'),
  /** Nazwa klienta, którą przekaźnik zwrócił przy sprawdzeniu klucza (/v1/whoami). */
  pushRelayClient: text('push_relay_client'),
  pushRelayUpdatedAt: ts('push_relay_updated_at'),
  updatedBy: uuid('updated_by').references(() => principals.id, { onDelete: 'set null' }),
  updatedAt: ts('updated_at'),
});

export const mobileTokenKind = pgEnum('mobile_token_kind', ['access', 'refresh']);

/** Ustawienia push urządzenia (typy powiadomień i godziny ciszy). */
export type MobilePushPrefsJson = {
  pushTypes?: string[];
  quietHours?: { start: string; end: string; timeZone: string } | null;
};

/**
 * Zalogowana instalacja aplikacji: jedno logowanie = jedno urządzenie (sesja). Wylogowanie albo odwołanie
 * ustawia revoked_at; ponowne logowanie tworzy nowy wiersz. Klucz DPoP (odcisk jkt) wiąże tokeny z telefonem.
 * Limity sesji (bezczynność, bezwzględny) liczone z bieżących zasad od last_seen_at i created_at.
 */
export const mobileDevices = pgTable(
  'mobile_devices',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    appKeyId: uuid('app_key_id').references(() => appKeys.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    model: text('model').notNull(),
    osVersion: text('os_version').notNull(),
    appVersion: text('app_version').notNull(),
    /** Odcisk klucza publicznego DPoP (RFC 7638, base64url SHA-256). */
    dpopJkt: text('dpop_jkt').notNull(),
    apnsToken: text('apns_token'),
    apnsEnv: text('apns_env'),
    /** App Attest: identyfikator klucza z poświadczenia (base64) i środowisko (production / development). */
    attestKeyId: text('attest_key_id'),
    attestEnv: text('attest_env'),
    pushPrefs: jsonb('push_prefs').$type<MobilePushPrefsJson>().notNull().default({}),
    /** Ostatnie potwierdzenie tożsamości (logowanie z TOTP albo step-up). */
    authTime: ts('auth_time').notNull(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    lastIp: text('last_ip'),
    revokedAt: ts('revoked_at'),
    /** logout | user | admin | app_key | reuse | password | logout_all | disabled */
    revokedReason: text('revoked_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('mobile_devices_user_idx').on(t.userId),
    index('mobile_devices_app_key_idx').on(t.appKeyId),
    uniqueIndex('mobile_devices_apns_uq').on(t.apnsToken),
  ],
);

/**
 * Tokeny sesji mobilnej (w bazie tylko skrót). Refresh jest jednorazowy: użycie ustawia used_at i wydaje nową
 * parę; ponowne użycie zużytego tokenu odwołuje urządzenie (wykrycie kradzieży).
 */
export const mobileTokens = pgTable(
  'mobile_tokens',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => mobileDevices.id, { onDelete: 'cascade' }),
    kind: mobileTokenKind('kind').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('mobile_tokens_hash_uq').on(t.tokenHash),
    index('mobile_tokens_device_idx').on(t.deviceId, t.kind),
  ],
);

export const pushDeliveryStatus = pgEnum('push_delivery_status', ['pending', 'sent', 'failed', 'skipped']);

/**
 * Powiadomienie push do jednego urządzenia. Tworzone w transakcji powiadomienia (outbox), wysyłane przez
 * worker po commicie. push_id (ap_psh_) trafia do APNs zamiast treści w trybie prywatnym: telefon pobiera
 * treść z GET /mobile/push/:pushId z kontrolą uprawnień w chwili odczytu.
 */
export const pushDeliveries = pgTable(
  'push_deliveries',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    pushId: text('push_id').notNull(),
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => mobileDevices.id, { onDelete: 'cascade' }),
    status: pushDeliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    /** Kiedy dodano zadanie do kolejki (null = czeka na dispatcher). */
    queuedAt: ts('queued_at'),
    sentAt: ts('sent_at'),
    apnsId: text('apns_id'),
    /** Powód błędu albo pominięcia (np. Unregistered, no-credentials). */
    error: text('error'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('push_deliveries_push_id_uq').on(t.pushId),
    uniqueIndex('push_deliveries_notification_device_uq').on(t.notificationId, t.deviceId),
    index('push_deliveries_pending_idx').on(t.createdAt).where(sql`${t.status} = 'pending'`),
    index('push_deliveries_device_idx').on(t.deviceId),
  ],
);

// ---------------------------------------------------------------------------------------------------------
// Poczta i powiadomienia (ADR-023)

/**
 * Dostawca e-mail (jeden wiersz). preset „env” albo brak hosta = SMTP_URL i MAIL_FROM ze środowiska.
 * Hasło SMTP szyfrowane AES-256-GCM kluczem z API_KEY_PEPPER; nigdy nie wraca w API.
 */
export const mailSettings = pgTable('mail_settings', {
  id: integer('id').primaryKey().default(1),
  preset: text('preset').notNull().default('env'),
  host: text('host'),
  port: integer('port'),
  /** starttls | tls | none */
  security: text('security').notNull().default('starttls'),
  username: text('username'),
  passwordEnc: text('password_enc'),
  fromName: text('from_name'),
  fromAddress: text('from_address'),
  replyTo: text('reply_to'),
  /** 0 = bez limitu. */
  dailyLimit: integer('daily_limit').notNull().default(0),
  /** Stopka wszystkich wiadomości (zwykły tekst). */
  footer: text('footer'),
  /** Losowy sekret w adresie webhooka zwrotów. */
  webhookSecret: text('webhook_secret').notNull(),
  lastTestAt: ts('last_test_at'),
  lastTestOk: boolean('last_test_ok'),
  lastError: text('last_error'),
  updatedBy: uuid('updated_by').references(() => principals.id, { onDelete: 'set null' }),
  updatedAt: ts('updated_at'),
});

export const emailDeliveryStatus = pgEnum('email_delivery_status', [
  'queued',
  'sent',
  'failed',
  'suppressed',
  'bounced',
  'complained',
]);

/**
 * Dziennik wysyłek e-mail. Treść (text, html) przechowujemy tylko do wysłania albo kilka dni po błędzie
 * (ponowienie): linki z tokenami nie zostają w bazie dłużej, niż to potrzebne.
 */
export const emailDeliveries = pgTable(
  'email_deliveries',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    /** invite | password_reset | digest | key_expiry | test */
    kind: text('kind').notNull(),
    to: text('to').notNull(),
    subject: text('subject').notNull(),
    text: text('text'),
    html: text('html'),
    status: emailDeliveryStatus('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    /** Message-ID nadany przy wysyłce (bez nawiasów): po nim webhook dostawcy znajduje wiadomość. */
    providerId: text('provider_id'),
    error: text('error'),
    createdAt: ts('created_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
    /** Kiedy przyszło zdarzenie od dostawcy (zwrot, skarga). */
    eventAt: ts('event_at'),
  },
  (t) => [
    index('email_deliveries_created_idx').on(t.createdAt),
    index('email_deliveries_provider_idx').on(t.providerId),
    index('email_deliveries_queued_idx').on(t.createdAt).where(sql`${t.status} = 'queued'`),
  ],
);

export const emailSuppressionReason = pgEnum('email_suppression_reason', [
  'hard_bounce',
  'complaint',
  'manual',
]);

/** Adresy, na które nie wysyłamy (po twardym zwrocie, skardze albo ręcznie). Adres małymi literami. */
export const emailSuppressions = pgTable('email_suppressions', {
  email: text('email').primaryKey(),
  reason: emailSuppressionReason('reason').notNull(),
  detail: text('detail'),
  createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
});

/** Własny temat i treść wiadomości; brak wiersza = treść domyślna z @ap/shared (MAIL_TEMPLATES). */
export const emailTemplates = pgTable('email_templates', {
  kind: text('kind').primaryKey(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  updatedBy: uuid('updated_by').references(() => principals.id, { onDelete: 'set null' }),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export type NotificationChannelsJson = Record<string, { email: boolean; push: boolean; locked: boolean }>;

/** Zasady powiadomień organizacji (jeden wiersz): kanały dla typów, opóźnienie e-maila zbiorczego, cisza. */
export const notificationPolicy = pgTable('notification_policy', {
  id: integer('id').primaryKey().default(1),
  channels: jsonb('channels').$type<NotificationChannelsJson>().notNull().default({}),
  digestDelayMin: integer('digest_delay_min').notNull().default(5),
  quietStart: text('quiet_start'),
  quietEnd: text('quiet_end'),
  timeZone: text('time_zone').notNull().default('Europe/Warsaw'),
  updatedBy: uuid('updated_by').references(() => principals.id, { onDelete: 'set null' }),
  updatedAt: ts('updated_at'),
});

// ---------------------------------------------------------------------------------------------------------
// Czat i Tablica (ADR-028)

export const chatChannelKind = pgEnum('chat_channel_kind', ['wall', 'channel']);

/** Kanał rozmów widoczny dla wszystkich; Tablica to jeden kanał rodzaju wall z postami. */
export const chatChannels = pgTable(
  'chat_channels',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    topic: text('topic').notNull().default(''),
    kind: chatChannelKind('kind').notNull().default('channel'),
    createdBy: uuid('created_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    archivedAt: ts('archived_at'),
  },
  (t) => [
    uniqueIndex('chat_channels_slug_uq').on(t.slug),
    uniqueIndex('chat_channels_wall_uq').on(t.kind).where(sql`${t.kind} = 'wall'`),
  ],
);

/** Wiadomość w kanale albo post na Tablicy; parentId = odpowiedź w wątku (jeden poziom). */
export const chatMessages = pgTable(
  'chat_messages',
  {
    /** UUIDv7: rośnie z czasem, służy jako kursor stron. */
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => chatChannels.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => chatMessages.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => principals.id, { onDelete: 'set null' }),
    /** Tytuł posta na Tablicy (null w kanałach i odpowiedziach). */
    title: text('title'),
    bodyMd: text('body_md').notNull(),
    /** Rozpoznane @wzmianki (principal id). */
    mentions: uuid('mentions').array().notNull().default(sql`'{}'::uuid[]`),
    /** Odnośniki #KLUCZ do obiektów: typ i id; tytuł i status czytane na bieżąco. */
    refs: jsonb('refs').$type<{ type: string; id: string }[]>().notNull().default([]),
    /** web | mobile | api | mcp */
    source: text('source').notNull().default('web'),
    replyCount: integer('reply_count').notNull().default(0),
    lastReplyAt: ts('last_reply_at'),
    pinnedAt: ts('pinned_at'),
    pinnedBy: uuid('pinned_by').references(() => principals.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    editedAt: ts('edited_at'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('chat_messages_channel_idx').on(t.channelId, t.id).where(sql`${t.parentId} is null`),
    index('chat_messages_parent_idx').on(t.parentId, t.id),
    index('chat_messages_pinned_idx').on(t.channelId).where(sql`${t.pinnedAt} is not null`),
    index('chat_messages_mentions_idx').using('gin', t.mentions),
  ],
);

/** Reakcja osoby albo agenta: stały zestaw kodów (like, done, eyes…). */
export const chatReactions = pgTable(
  'chat_reactions',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    principalId: uuid('principal_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.principalId, t.code] })],
);

/** Znacznik przeczytania kanału: wszystko do lastReadAt jest przeczytane. */
export const chatReads = pgTable(
  'chat_reads',
  {
    principalId: uuid('principal_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    channelId: uuid('channel_id')
      .notNull()
      .references(() => chatChannels.id, { onDelete: 'cascade' }),
    lastReadAt: ts('last_read_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.principalId, t.channelId] })],
);

// ---------------------------------------------------------------------------------------------------------
// Agent AI: wbudowany asystent (ADR-029)

/** Ustawienia Agenta AI (jeden wiersz): dostawca modelu, klucz, limity. */
export const assistantSettings = pgTable('assistant_settings', {
  id: integer('id').primaryKey().default(1),
  enabled: boolean('enabled').notNull().default(false),
  /** anthropic | openai | deepseek | compatible */
  provider: text('provider').notNull().default('anthropic'),
  model: text('model').notNull().default('claude-opus-5-5'),
  baseUrl: text('base_url'),
  apiKeyEnc: text('api_key_enc'),
  apiKeyHint: text('api_key_hint'),
  displayName: text('display_name').notNull().default('Agent AI'),
  instructions: text('instructions').notNull().default(''),
  allowedRoles: text('allowed_roles').array().notNull().default(sql`'{admin,member,viewer}'::text[]`),
  mentionsEnabled: boolean('mentions_enabled').notNull().default(true),
  answerAgents: boolean('answer_agents').notNull().default(false),
  /** 0 = bez limitu. */
  monthlyBudgetCents: integer('monthly_budget_cents').notNull().default(0),
  dailyRequestsPerUser: integer('daily_requests_per_user').notNull().default(200),
  maxSteps: integer('max_steps').notNull().default(12),
  maxWritesPerRun: integer('max_writes_per_run').notNull().default(20),
  /** Ceny w centach (USD) za milion tokenów, do szacowania kosztu. */
  priceInputCents: integer('price_input_cents').notNull().default(400),
  priceOutputCents: integer('price_output_cents').notNull().default(2000),
  priceCachedCents: integer('price_cached_cents').notNull().default(20),
  retentionDays: integer('retention_days').notNull().default(90),
  lastTestAt: ts('last_test_at'),
  lastTestOk: boolean('last_test_ok'),
  lastError: text('last_error'),
  updatedBy: uuid('updated_by').references(() => principals.id, { onDelete: 'set null' }),
  updatedAt: ts('updated_at'),
});

/** Rozmowa osoby z Agentem AI (zakładka Agent). */
export const assistantConversations = pgTable(
  'assistant_conversations',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => principals.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('Nowa rozmowa'),
    /** Obiekt, z którego otwarto rozmowę: project | task | note | diagram | artifact. */
    contextType: text('context_type'),
    contextKey: text('context_key'),
    /** web | mobile | api */
    source: text('source').notNull().default('web'),
    /**
     * Historia w formacie dostawcy (tylko dopisywana): bloki myślenia i narzędzi wracają do modelu bez zmian.
     * Po zmianie dostawcy albo modelu historia jest budowana od nowa z wiadomości.
     */
    native: jsonb('native').$type<{ provider: string; model: string; messages: unknown[] } | null>(),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    archivedAt: ts('archived_at'),
  },
  (t) => [index('assistant_conversations_owner_idx').on(t.ownerId, t.updatedAt)],
);

export const assistantRunStatus = pgEnum('assistant_run_status', [
  'queued',
  'running',
  'awaiting_confirmation',
  'succeeded',
  'failed',
  'cancelled',
]);

/** Jeden przebieg agenta: odpowiedź w rozmowie albo na wzmiankę. Liczniki zużycia i kosztu. */
export const assistantRuns = pgTable(
  'assistant_runs',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    /** chat | mention */
    trigger: text('trigger').notNull(),
    conversationId: uuid('conversation_id').references(() => assistantConversations.id, {
      onDelete: 'cascade',
    }),
    requestedBy: uuid('requested_by').references(() => principals.id, { onDelete: 'set null' }),
    /** Wzmianka: obiekt i jego klucz (task, note, diagram, project, chat_message). */
    objectType: text('object_type'),
    objectId: text('object_id'),
    objectKey: text('object_key'),
    projectId: uuid('project_id'),
    /** Komentarz albo wiadomość czatu ze wzmianką (odpowiedź trafia w to samo miejsce). */
    sourceId: text('source_id'),
    status: assistantRunStatus('status').notNull().default('queued'),
    provider: text('provider'),
    model: text('model'),
    inputTokens: integer('input_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** Szacowany koszt w mikrodolarach (1e-6 USD) według cen z ustawień. */
    costMicro: bigint('cost_micro', { mode: 'number' }).notNull().default(0),
    steps: integer('steps').notNull().default(0),
    writes: integer('writes').notNull().default(0),
    latencyMs: integer('latency_ms'),
    error: text('error'),
    /** Stan pętli przy oczekiwaniu na potwierdzenie (wywołania narzędzi do wykonania). */
    pending: jsonb('pending').$type<unknown>(),
    createdAt: ts('created_at').notNull().defaultNow(),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
  },
  (t) => [
    index('assistant_runs_requested_idx').on(t.requestedBy, t.createdAt),
    index('assistant_runs_created_idx').on(t.createdAt),
    index('assistant_runs_queued_idx').on(t.createdAt).where(sql`${t.status} = 'queued'`),
    index('assistant_runs_conversation_idx').on(t.conversationId, t.createdAt),
  ],
);

/** Wiadomość w rozmowie: bloki tekstu, kroków narzędzi i potwierdzeń. */
export const assistantMessages = pgTable(
  'assistant_messages',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => assistantConversations.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => assistantRuns.id, { onDelete: 'set null' }),
    /** user | assistant */
    role: text('role').notNull(),
    content: jsonb('content').$type<unknown[]>().notNull().default([]),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('assistant_messages_conversation_idx').on(t.conversationId, t.id)],
);

/** Dziennik wywołań narzędzi przez agenta (panel Zapytania). */
export const assistantToolCalls = pgTable(
  'assistant_tool_calls',
  {
    id: uuid('id').primaryKey().$defaultFn(uuidv7),
    runId: uuid('run_id')
      .notNull()
      .references(() => assistantRuns.id, { onDelete: 'cascade' }),
    callId: text('call_id').notNull(),
    tool: text('tool').notNull(),
    args: jsonb('args').$type<unknown>(),
    /** ok | error | needs_confirmation | rejected */
    status: text('status').notNull(),
    summary: text('summary').notNull().default(''),
    write: boolean('write').notNull().default(false),
    durationMs: integer('duration_ms'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('assistant_tool_calls_run_idx').on(t.runId, t.createdAt)],
);
