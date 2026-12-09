import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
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
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`)],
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

/** Liczniki kluczy biznesowych: project:<id> dla WEB-1…, "task" dla T-1…, "note" dla N-1… */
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
    ...actorCols(),
  },
  (t) => [
    uniqueIndex('tasks_key_uq').on(t.key),
    index('tasks_project_status_idx').on(t.projectId, t.status, t.position),
    index('tasks_assignee_idx').on(t.assigneeId),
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
    ...actorCols(),
  },
  (t) => [uniqueIndex('notes_key_uq').on(t.key), index('notes_project_idx').on(t.projectId)],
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
    /** null dla pingu testowego. */
    eventSeq: bigint('event_seq', { mode: 'number' }),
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
  },
  (t) => [
    uniqueIndex('webhook_deliveries_event_uq')
      .on(t.webhookId, t.eventSeq)
      .where(sql`${t.eventSeq} is not null`),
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
