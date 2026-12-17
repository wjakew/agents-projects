import { z } from 'zod';
import { AGENT_MODES, type AgentMode } from './collab';
import { type PrincipalRef, type ProjectRef, projectKeySchema } from './domain';

// ---------- Macierz uprawnień agenta ----------

export const AGENT_RESOURCES = [
  'projects',
  'tasks',
  'notes',
  'diagrams',
  'artifacts',
  'files',
  'users',
  'chat',
] as const;
export type AgentResource = (typeof AGENT_RESOURCES)[number];
export const AGENT_RESOURCE_LABELS: Record<AgentResource, string> = {
  projects: 'Projekty',
  tasks: 'Zadania',
  notes: 'Notatki',
  diagrams: 'Diagramy',
  artifacts: 'Artefakty',
  files: 'Pliki',
  users: 'Użytkownicy',
  chat: 'Czat i Tablica',
};

export const AGENT_ACTIONS = ['read', 'create', 'update', 'delete'] as const;
export type AgentAction = (typeof AGENT_ACTIONS)[number];
export const AGENT_ACTION_LABELS: Record<AgentAction, string> = {
  read: 'Odczyt',
  create: 'Tworzenie',
  update: 'Edycja',
  delete: 'Usuwanie',
};

/** Komórki macierzy, które mają sens: plików się nie edytuje, użytkowników agent tylko czyta. */
export const AGENT_ALLOWED_ACTIONS: Record<AgentResource, readonly AgentAction[]> = {
  projects: AGENT_ACTIONS,
  tasks: AGENT_ACTIONS,
  notes: AGENT_ACTIONS,
  diagrams: AGENT_ACTIONS,
  artifacts: AGENT_ACTIONS,
  files: ['read', 'create', 'delete'],
  users: ['read'],
  chat: AGENT_ACTIONS,
};

export type AgentPermissions = Record<AgentResource, AgentAction[]>;

/** Zapis bez odczytu nie ma sensu: każde uprawnienie zapisu dokłada odczyt. */
const actions = (r: AgentResource) =>
  z
    .array(z.enum(AGENT_ALLOWED_ACTIONS[r] as unknown as [AgentAction, ...AgentAction[]]), {
      error: 'Nieprawidłowe uprawnienie',
    })
    .default([]);
export const agentPermissionsSchema = z
  .object(
    {
      projects: actions('projects'),
      tasks: actions('tasks'),
      notes: actions('notes'),
      diagrams: actions('diagrams'),
      artifacts: actions('artifacts'),
      files: actions('files'),
      users: actions('users'),
      chat: actions('chat'),
    },
    { error: 'Podaj uprawnienia agenta' },
  )
  .transform((p): AgentPermissions => {
    const out = {} as AgentPermissions;
    for (const r of AGENT_RESOURCES) {
      const set = new Set<AgentAction>(p[r] ?? []);
      if (set.size) set.add('read');
      out[r] = AGENT_ACTIONS.filter((a) => set.has(a));
    }
    return out;
  });

/** Uprawnienia startowe z dokumentacji („Hermes – asystent”). */
export const DEFAULT_AGENT_PERMISSIONS: AgentPermissions = {
  projects: ['read', 'create', 'update'],
  tasks: ['read', 'create', 'update'],
  notes: ['read', 'create', 'update'],
  diagrams: ['read', 'create', 'update'],
  artifacts: ['read', 'create', 'update'],
  files: ['read', 'create'],
  users: ['read'],
  chat: ['read', 'create', 'update'],
};

/** Gotowe zestawy uprawnień w formularzu agenta. */
export const AGENT_PERMISSION_PRESETS: {
  id: string;
  label: string;
  hint: string;
  permissions: AgentPermissions;
}[] = [
  {
    id: 'read',
    label: 'Tylko odczyt',
    hint: 'Czyta wszystko, nic nie zmienia',
    permissions: Object.fromEntries(AGENT_RESOURCES.map((r) => [r, ['read']])) as unknown as AgentPermissions,
  },
  {
    id: 'assistant',
    label: 'Asystent',
    hint: 'Tworzy i edytuje, nie usuwa',
    permissions: DEFAULT_AGENT_PERMISSIONS,
  },
  {
    id: 'full',
    label: 'Pełny dostęp',
    hint: 'Wszystkie akcje, także usuwanie',
    permissions: Object.fromEntries(
      AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
    ) as unknown as AgentPermissions,
  },
];

/** Uprawnienia dopełnione pustymi listami (agenci sprzed dodania nowego zasobu). */
export function normalizePermissions(p: Partial<Record<AgentResource, AgentAction[]>>): AgentPermissions {
  return Object.fromEntries(AGENT_RESOURCES.map((r) => [r, p[r] ?? []])) as AgentPermissions;
}

/** Skrót do tabel: „Projekty RW · Pliki R”. */
export function permissionsSummary(p: AgentPermissions): string {
  const parts = AGENT_RESOURCES.filter((r) => p[r]?.length).map((r) => {
    const a = p[r];
    const code = `${a.includes('read') ? 'R' : ''}${a.some((x) => x !== 'read') ? 'W' : ''}${a.includes('delete') ? 'D' : ''}`;
    return `${AGENT_RESOURCE_LABELS[r]} ${code}`;
  });
  return parts.join(' · ') || 'Brak uprawnień';
}

// ---------- Zakres obiektów ----------

export const AGENT_SCOPE_MODES = ['all', 'projects', 'lead'] as const;
export type AgentScopeMode = (typeof AGENT_SCOPE_MODES)[number];

export const agentScopeSchema = z
  .object({
    mode: z.enum(AGENT_SCOPE_MODES, { error: 'Wybierz zakres obiektów' }),
    /** Dla mode=projects: projekty, do których agent ma dostęp. */
    projectKeys: z.array(projectKeySchema).max(200).default([]),
    /** Dla mode=lead: agent widzi projekty, których liderem jest ta osoba. */
    leadId: z.uuid('Wybierz lidera').nullable().default(null),
    /** Zadania i notatki bez projektu. */
    standalone: z.boolean().default(true),
  })
  .refine((s) => s.mode !== 'lead' || !!s.leadId, { path: ['leadId'], message: 'Wybierz lidera projektów' });
export type AgentScopeInput = z.infer<typeof agentScopeSchema>;

// ---------- Agenci i klucze ----------

export const KEY_EXPIRY_DAYS = [30, 90, 365] as const;
const expirySchema = z
  .union([z.literal(30), z.literal(90), z.literal(365), z.null()], { error: 'Wybierz czas ważności klucza' })
  .default(90);

const agentNameSchema = z
  .string({ error: 'Podaj nazwę agenta' })
  .trim()
  .min(2, 'Nazwa musi mieć co najmniej 2 znaki')
  .max(60, 'Nazwa może mieć najwyżej 60 znaków');
const descriptionSchema = z.string().trim().max(500, 'Opis może mieć najwyżej 500 znaków');

export const createAgentSchema = z.object({
  name: agentNameSchema,
  description: descriptionSchema.default(''),
  ownerId: z.uuid('Nieprawidłowy właściciel').nullable().optional(),
  permissions: agentPermissionsSchema,
  scope: agentScopeSchema,
  /** draft: zmiany agenta czekają na akceptację człowieka. */
  mode: z.enum(AGENT_MODES, { error: 'Wybierz tryb zapisu' }).default('full'),
  /** Agent sam zakłada i zmienia swoje webhooki (API i MCP). */
  selfWebhooks: z.boolean().default(true),
  keyExpiresInDays: expirySchema,
});
export type CreateAgentInput = z.infer<typeof createAgentSchema>;

export const updateAgentSchema = z
  .object({
    name: agentNameSchema.optional(),
    description: descriptionSchema.optional(),
    ownerId: z.uuid('Nieprawidłowy właściciel').nullable().optional(),
    status: z.enum(['active', 'suspended']).optional(),
    permissions: agentPermissionsSchema.optional(),
    scope: agentScopeSchema.optional(),
    mode: z.enum(AGENT_MODES, { error: 'Wybierz tryb zapisu' }).optional(),
    selfWebhooks: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Brak zmian do zapisania');
export type UpdateAgentInput = z.infer<typeof updateAgentSchema>;

/** Adres IP albo sieć CIDR (IPv4 lub IPv6). */
export const ipRuleSchema = z
  .string()
  .trim()
  .pipe(
    z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()], {
      error: 'Podaj adres IP lub sieć CIDR, np. 203.0.113.7 albo 10.0.0.0/24',
    }),
  );
const allowedIpsSchema = z.array(ipRuleSchema).max(50, 'Najwyżej 50 adresów').default([]);
const keyNameSchema = z.string().trim().max(60, 'Nazwa klucza może mieć najwyżej 60 znaków');

export const createKeySchema = z.object({
  name: keyNameSchema.default(''),
  expiresInDays: expirySchema,
  allowedIps: allowedIpsSchema,
});
export type CreateKeyInput = z.infer<typeof createKeySchema>;

export const updateKeySchema = z
  .object({
    name: keyNameSchema.optional(),
    allowedIps: z.array(ipRuleSchema).max(50, 'Najwyżej 50 adresów').optional(),
  })
  .refine((v) => v.name !== undefined || v.allowedIps !== undefined, 'Brak zmian do zapisania');
export type UpdateKeyInput = z.infer<typeof updateKeySchema>;

/** Rotacja: nowy klucz z tymi samymi ustawieniami, stary działa jeszcze przez okres przejściowy. */
export const KEY_ROTATION_GRACE_HOURS = [0, 1, 24, 168] as const;
export const rotateKeySchema = z.object({
  graceHours: z
    .union([z.literal(0), z.literal(1), z.literal(24), z.literal(168)], {
      error: 'Wybierz okres przejściowy',
    })
    .default(24),
  expiresInDays: expirySchema,
});
export type RotateKeyInput = z.infer<typeof rotateKeySchema>;

export type ApiKeyStatus = 'active' | 'expired' | 'revoked';
export interface ApiKeyDto {
  id: string;
  name: string;
  /** Początek klucza do rozpoznania, np. ap_live_7Kq2. */
  prefix: string;
  status: ApiKeyStatus;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** Dozwolone adresy IP / sieci; pusta lista = bez ograniczeń. */
  allowedIps: string[];
  rotatedFromId: string | null;
}
export interface CreatedKeyDto {
  key: ApiKeyDto;
  /** Pełny klucz: pokazywany tylko raz, w bazie jest tylko jego skrót. */
  secret: string;
}

export interface AgentScopeDto {
  mode: AgentScopeMode;
  projects: ProjectRef[];
  lead: PrincipalRef | null;
  standalone: boolean;
}
export interface AgentDto {
  id: string;
  name: string;
  description: string;
  avatarColor: string;
  status: 'active' | 'suspended';
  owner: PrincipalRef | null;
  permissions: AgentPermissions;
  scope: AgentScopeDto;
  mode: AgentMode;
  /** Agent sam zarządza swoimi webhookami (API i MCP). */
  selfWebhooks: boolean;
  /** Propozycje czekające na akceptację. */
  pendingProposals: number;
  keys: ApiKeyDto[];
  lastSeenAt: string | null;
  /** Liczba zmian danych wykonanych przez agenta w ostatnich 24 h. */
  changes24h: number;
  /** Wywołania API (REST i MCP) i błędy (status >= 400) w ostatnich 24 h. */
  calls24h: number;
  errors24h: number;
  webhooks: number;
  /** Nieudane dostarczenia webhooków w ostatnich 24 h. */
  failedDeliveries24h: number;
  /** Wywołania API dziennie z 7 dni, od najstarszego (ostatni = dziś). */
  calls7d: number[];
  /** Artefakty utworzone przez agenta (bez kosza). */
  artifacts: number;
  createdAt: string;
}
export interface CreatedAgentDto {
  agent: AgentDto;
  secret: string;
}

/** GET /me: kim jestem i co mogę. */
export type WhoAmIDto =
  | { kind: 'user'; id: string; name: string; email: string; role: 'admin' | 'member' | 'viewer' }
  | {
      kind: 'agent';
      id: string;
      name: string;
      description: string;
      permissions: AgentPermissions;
      scope: AgentScopeDto;
      mode: AgentMode;
      key: { prefix: string; expiresAt: string | null };
      webhooks: AgentWebhooksInfoDto;
    };

/** Najwięcej webhooków na agenta. */
export const WEBHOOK_LIMIT = 10;

/** Webhooki agenta w GET /me i /me/permissions. */
export interface AgentWebhooksInfoDto {
  /** Agent sam zakłada i zmienia webhooki (inaczej robi to tylko administrator). */
  selfManaged: boolean;
  max: number;
  used: number;
  /** Webhooki wyłączone (ręcznie albo automatycznie po serii porażek). */
  inactive: number;
}

export function scopeSummary(s: AgentScopeDto): string {
  const extra = s.standalone ? ' + obiekty bez projektu' : '';
  if (s.mode === 'all') return 'Wszystkie projekty i obiekty';
  if (s.mode === 'lead') return `Projekty lidera: ${s.lead?.name ?? '—'}${extra}`;
  if (!s.projects.length) return s.standalone ? 'Tylko obiekty bez projektu' : 'Brak projektów';
  return `${s.projects.map((p) => p.key).join(', ')}${extra}`;
}

// ---------- Zdarzenia ----------

export const eventListQuerySchema = z.object({
  /** Kursor: zwraca zdarzenia nowsze niż ten numer, od najstarszego. */
  after: z.coerce.number().int().min(0, 'Nieprawidłowy kursor').optional(),
  /** Stronicowanie wstecz (feed aktywności): zdarzenia starsze niż ten numer, od najnowszego. */
  before: z.coerce.number().int().min(1, 'Nieprawidłowy kursor').optional(),
  limit: z.coerce.number().int().min(1).max(200, 'Limit to najwyżej 200').default(50),
  actor: z.enum(['agents', 'humans']).optional(),
  /** Zdarzenia jednego autora (człowieka albo agenta), np. historia działań agenta. */
  actorId: z.uuid('Nieprawidłowy autor').optional(),
  project: projectKeySchema.optional(),
  types: z
    .string()
    .max(500)
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : undefined,
    ),
});
export type EventListQuery = z.infer<typeof eventListQuerySchema>;

export interface EventDto {
  /** Numer zdarzenia: rosnący, służy jako kursor. */
  seq: number;
  type: string;
  at: string;
  actor: PrincipalRef | null;
  objectType: 'project' | 'task' | 'note' | 'diagram' | 'artifact' | 'chat_message' | 'chat_channel';
  objectId: string;
  /** Klucz obiektu w chwili zdarzenia (WEB-12, N-3, WEB). */
  objectKey: string | null;
  project: ProjectRef | null;
  data: Record<string, unknown>;
}
/** GET /agents/:id/audit: zmiany konfiguracji agenta (uprawnienia, klucze, webhooki), od najnowszej. */
export const agentAuditQuerySchema = z.object({
  before: z.coerce.number().int().min(1, 'Nieprawidłowy kursor').optional(),
  limit: z.coerce.number().int().min(1).max(100, 'Limit to najwyżej 100').default(30),
});
export type AgentAuditQuery = z.infer<typeof agentAuditQuerySchema>;

export interface AgentAuditEntryDto {
  seq: number;
  /** agent.created, agent.updated, agent.key_rotated, webhook.created… */
  type: string;
  at: string;
  /** Kto zmienił (administrator albo agent przy własnych webhookach). */
  actor: PrincipalRef | null;
  data: Record<string, unknown>;
}
export interface AgentAuditPageDto {
  items: AgentAuditEntryDto[];
  /** Podaj jako ?before=, żeby dostać starsze; null: nie ma starszych. */
  nextBefore: number | null;
}

/** POST /agents/:id/keys/revoke-all */
export interface RevokeAllKeysDto {
  revoked: number;
}

export interface EventPageDto {
  items: EventDto[];
  /** Podaj jako ?after= w następnym wywołaniu, żeby dostać tylko nowe zmiany. */
  nextCursor: number;
}

// ---------- Mapa aktywności (heatmapa zmian) ----------

/** Czy strefa czasowa IANA jest znana (np. Europe/Warsaw). */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const eventHeatmapQuerySchema = z.object({
  /** Liczba tygodni wstecz (pełne tygodnie od poniedziałku, ostatni kończy się dziś). */
  weeks: z.coerce.number().int().min(1, 'Co najmniej 1 tydzień').max(53, 'Najwyżej 53 tygodnie').default(53),
  /** Strefa czasowa, w której liczymy dni (domyślnie UTC). */
  tz: z
    .string()
    .max(64)
    .refine((v) => /^[A-Za-z0-9_+\-/]+$/.test(v) && isTimeZone(v), 'Nieznana strefa czasowa')
    .default('UTC'),
  actor: z.enum(['agents', 'humans']).optional(),
  actorId: z.uuid('Nieprawidłowy autor').optional(),
  project: projectKeySchema.optional(),
});
export type EventHeatmapQuery = z.infer<typeof eventHeatmapQuerySchema>;

export interface EventHeatmapDayDto {
  /** Dzień w strefie z zapytania, YYYY-MM-DD. */
  date: string;
  /** Wszystkie zmiany tego dnia. */
  count: number;
  /** W tym zmiany agentów (reszta: ludzie). */
  agents: number;
}

export interface EventHeatmapDto {
  /** Pierwszy dzień (poniedziałek) i ostatni (dziś), YYYY-MM-DD. */
  from: string;
  to: string;
  tz: string;
  /** Każdy dzień zakresu po kolei, także bez zmian. */
  days: EventHeatmapDayDto[];
  total: number;
  /** Największa liczba zmian jednego dnia (skala kolorów). */
  max: number;
}

// ---------- Samosprawdzenie agenta (GET /me/permissions, GET /health/agent) ----------

/** ?check=tasks:update&object=WEB-12 */
export const permissionCheckQuerySchema = z.object({
  check: z
    .string()
    .trim()
    .regex(/^[a-z]+:[a-z]+$/, 'Podaj sprawdzenie w formacie zasób:akcja, np. tasks:update')
    .refine((v) => {
      const [r, a] = v.split(':');
      return (
        (AGENT_RESOURCES as readonly string[]).includes(r!) &&
        (AGENT_ACTIONS as readonly string[]).includes(a!)
      );
    }, 'Nieznany zasób lub akcja, np. tasks:update')
    .optional(),
  object: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{0,9}(-\d{1,9})?$/, 'Podaj klucz obiektu, np. WEB-12, N-3, D-4, A-5 albo WEB')
    .optional(),
});
export type PermissionCheckQuery = z.infer<typeof permissionCheckQuerySchema>;

export interface PermissionCheckDto {
  resource: AgentResource;
  action: AgentAction;
  /** Macierz uprawnień pozwala na akcję. */
  allowed: boolean;
  /** Dla ?object=: obiekt istnieje i jest w zakresie (null, gdy nie podano obiektu). */
  inScope: boolean | null;
  reason: string;
}

export interface CapabilityDto {
  id: string;
  kind: 'rest' | 'mcp';
  /** REST: "GET /api/v1/tasks"; MCP: nazwa narzędzia. */
  call: string;
  resource: AgentResource | null;
  action: AgentAction | null;
  /** Wymaga ustawienia agenta (selfWebhooks: administrator pozwala na samodzielne webhooki). */
  flag?: 'selfWebhooks';
  summary: string;
  allowed: boolean;
}

export interface PermissionsReportDto {
  kind: 'agent' | 'user';
  id: string;
  name: string;
  /** Ludzie: rola; agenci: null. */
  role: 'admin' | 'member' | 'viewer' | null;
  permissions: AgentPermissions;
  scope: AgentScopeDto | null;
  mode: AgentMode | null;
  limits: { requestsPerMinute: number; writesPerMinute: number } | null;
  key: { prefix: string; expiresAt: string | null } | null;
  /** Agenci: webhooki; ludzie: null. */
  webhooks: AgentWebhooksInfoDto | null;
  /** Czytelne podsumowanie, np. „Projekty RW · Pliki R”. */
  summary: string;
  capabilities: CapabilityDto[];
  check: PermissionCheckDto | null;
}

export interface AgentHealthDto {
  status: 'ok' | 'degraded';
  version: string;
  time: string;
  checks: { database: boolean; redis: boolean };
  auth: {
    kind: 'agent' | 'user';
    id: string;
    name: string;
    keyPrefix: string | null;
    keyExpiresAt: string | null;
    keyExpiresInDays: number | null;
    mode: AgentMode | null;
  };
  /** Aktualna wersja skilla agenta (porównaj z plikiem VERSION); null dla człowieka. */
  skillVersion: string | null;
  /** Rzeczy do uwagi, np. klucz wygasa za 3 dni. */
  warnings: string[];
}

/** GET /me/skill/version?current=1.0.0%2B3f9a1c0b2e (plus w query trzeba kodować jako %2B). */
export const skillVersionQuerySchema = z.object({
  current: z
    .string()
    .trim()
    // W query stringu "+" jest spacją (form-urlencoded), a wersja skilla ma format
    // 1.0.0+<skrót>. Normalizacja sprawia, że ?current=1.0.0+3f9a1c0b2e (bez kodowania,
    // tak jak w dokumentacji) też przechodzi walidację i nie kończy się błędem 400.
    .transform((v) => v.replaceAll(' ', '+'))
    .pipe(
      z
        .string()
        .max(64, 'Wersja może mieć najwyżej 64 znaki')
        .regex(/^[0-9A-Za-z.+-]*$/, 'Nieprawidłowa wersja, np. 1.0.0+3f9a1c0b2e'),
    )
    .optional(),
});
export type SkillVersionQuery = z.infer<typeof skillVersionQuerySchema>;

// ---------- Wyszukiwanie osób (wzmianki, przypisania) ----------

export const principalSearchQuerySchema = z.object({
  q: z.string().trim().max(80, 'Zapytanie może mieć najwyżej 80 znaków').default(''),
  kind: z.enum(['user', 'agent']).optional(),
  limit: z.coerce.number().int().min(1).max(50, 'Limit to najwyżej 50').default(20),
});
export type PrincipalSearchQuery = z.infer<typeof principalSearchQuerySchema>;

export interface PrincipalSearchItemDto extends PrincipalRef {
  /** Gotowa wzmianka do wklejenia w komentarzu, np. „@Anna Nowak”. */
  mention: string;
  /** Można przypisać zadanie (assigneeId) albo uczynić liderem (leadId, tylko ludzie). */
  assignable: boolean;
}
