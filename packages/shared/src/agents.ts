import { z } from 'zod';
import { AGENT_MODES, type AgentMode } from './collab';
import { type PrincipalRef, type ProjectRef, projectKeySchema } from './domain';

// ---------- Macierz uprawnień agenta ----------

export const AGENT_RESOURCES = ['projects', 'tasks', 'notes', 'diagrams', 'files', 'users'] as const;
export type AgentResource = (typeof AGENT_RESOURCES)[number];
export const AGENT_RESOURCE_LABELS: Record<AgentResource, string> = {
  projects: 'Projekty',
  tasks: 'Zadania',
  notes: 'Notatki',
  diagrams: 'Diagramy',
  files: 'Pliki',
  users: 'Użytkownicy',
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
  files: ['read', 'create', 'delete'],
  users: ['read'],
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
      files: actions('files'),
      users: actions('users'),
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
  files: ['read', 'create'],
  users: ['read'],
};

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
    };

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
  objectType: 'project' | 'task' | 'note' | 'diagram';
  objectId: string;
  /** Klucz obiektu w chwili zdarzenia (WEB-12, N-3, WEB). */
  objectKey: string | null;
  project: ProjectRef | null;
  data: Record<string, unknown>;
}
export interface EventPageDto {
  items: EventDto[];
  /** Podaj jako ?after= w następnym wywołaniu, żeby dostać tylko nowe zmiany. */
  nextCursor: number;
}
