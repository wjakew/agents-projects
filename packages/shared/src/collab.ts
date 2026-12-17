import { z } from 'zod';
import type { PrincipalRef, ProjectRef } from './domain';

// ---------- Komentarze i @wzmianki ----------

const commentBody = z
  .string({ error: 'Wpisz treść komentarza' })
  .trim()
  .min(1, 'Wpisz treść komentarza')
  .max(10_000, 'Komentarz może mieć najwyżej 10000 znaków');

export const createCommentSchema = z.object({ body: commentBody });
export const updateCommentSchema = z.object({ body: commentBody });
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

export interface CommentDto {
  id: string;
  body: string;
  author: PrincipalRef | null;
  /** Osoby i agenci wspomniani przez @Imię Nazwisko. */
  mentions: PrincipalRef[];
  createdAt: string;
  editedAt: string | null;
}

/**
 * Wzmianki w tekście: „@” i nazwa osoby lub agenta (bez rozróżniania wielkości liter, najdłuższe
 * dopasowanie wygrywa, np. „@Anna Nowak” przed „@Anna”). Zwraca id rozpoznanych osób.
 */
export function findMentions(text: string, people: { id: string; name: string }[]): string[] {
  const sorted = [...people].sort((a, b) => b.name.length - a.name.length);
  const found = new Set<string>();
  const lower = text.toLowerCase();
  let i = lower.indexOf('@');
  while (i !== -1) {
    const prev = i === 0 ? ' ' : lower[i - 1]!;
    if (!/[\p{L}\p{N}_.]/u.test(prev)) {
      for (const p of sorted) {
        const n = p.name.toLowerCase();
        if (!n || !lower.startsWith(n, i + 1)) continue;
        const next = lower[i + 1 + n.length];
        if (next === undefined || !/[\p{L}\p{N}_]/u.test(next)) {
          found.add(p.id);
          break;
        }
      }
    }
    i = lower.indexOf('@', i + 1);
  }
  return [...found];
}

// ---------- Powiadomienia ----------

export const NOTIFICATION_TYPES = ['mention', 'assigned', 'comment', 'proposal', 'proposal_decided'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export const NOTIFICATION_LABELS: Record<NotificationType, string> = {
  mention: 'wspomniał(a) o Tobie',
  assigned: 'przypisał(a) Ci zadanie',
  comment: 'skomentował(a)',
  proposal: 'proponuje zmianę',
  proposal_decided: 'rozpatrzył(a) propozycję',
};

export interface NotificationDto {
  id: string;
  type: NotificationType;
  actor: PrincipalRef | null;
  objectType: string;
  objectKey: string | null;
  title: string;
  excerpt: string;
  createdAt: string;
  readAt: string | null;
}
export interface NotificationPageDto {
  items: NotificationDto[];
  unread: number;
}
export const notificationListQuerySchema = z.object({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100, 'Limit to najwyżej 100').default(30),
});
export const markNotificationsSchema = z
  .object({
    ids: z
      .array(z.uuid({ error: 'Nieprawidłowy identyfikator' }))
      .max(200)
      .optional(),
    all: z.boolean().optional(),
  })
  .refine((v) => v.all || v.ids?.length, { error: 'Wskaż powiadomienia albo all: true' });

export const updatePreferencesSchema = z
  .object({
    notifyEmail: z.boolean().optional(),
    /** Typy powiadomień w e-mailu zbiorczym; null = domyślne organizacji. Obowiązkowych nie da się wyłączyć. */
    emailTypes: z
      .array(z.enum(NOTIFICATION_TYPES, { error: 'Nieznany typ powiadomienia' }))
      .max(NOTIFICATION_TYPES.length)
      .nullable()
      .optional(),
  })
  .refine((v) => v.notifyEmail !== undefined || v.emailTypes !== undefined, {
    error: 'Brak zmian do zapisania',
  });
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

// ---------- Etykiety ----------

export const labelNameSchema = z
  .string({ error: 'Podaj nazwę etykiety' })
  .trim()
  .min(1, 'Podaj nazwę etykiety')
  .max(30, 'Etykieta może mieć najwyżej 30 znaków')
  .regex(/^[^,]+$/, 'Etykieta nie może zawierać przecinka');
export const LABEL_COLORS = ['blue', 'green', 'red', 'orange', 'purple', 'teal', 'magenta', 'gray'] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];
export const updateLabelSchema = z
  .object({ name: labelNameSchema.optional(), color: z.enum(LABEL_COLORS).optional() })
  .refine((v) => v.name !== undefined || v.color !== undefined, { error: 'Brak zmian do zapisania' });
export interface LabelDto {
  id: string;
  name: string;
  color: LabelColor;
}
export interface LabelWithCountDto extends LabelDto {
  tasks: number;
}

// ---------- Zapisane filtry ----------

/** Klucze filtra listy zadań, które można zapisać. */
export const FILTER_KEYS = ['project', 'assignee', 'status', 'label', 'due', 'q'] as const;
export const savedFilterSchema = z.object({
  name: z
    .string({ error: 'Podaj nazwę filtra' })
    .trim()
    .min(1, 'Podaj nazwę filtra')
    .max(60, 'Nazwa może mieć najwyżej 60 znaków'),
  query: z
    .partialRecord(z.enum(FILTER_KEYS), z.string().max(200))
    .refine((q) => Object.values(q).some(Boolean), { error: 'Filtr jest pusty' }),
});
export interface SavedFilterDto {
  id: string;
  name: string;
  query: Partial<Record<(typeof FILTER_KEYS)[number], string>>;
  createdAt: string;
}

// ---------- Wyszukiwanie ----------

export const searchQuerySchema = z.object({
  q: z.string({ error: 'Wpisz frazę' }).trim().min(1, 'Wpisz frazę').max(200),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchResultType = 'task' | 'note' | 'project' | 'diagram';
export interface SearchResultDto {
  type: SearchResultType;
  key: string;
  title: string;
  /** Kontekst: projekt, status, fragment treści. */
  subtitle: string;
  project: ProjectRef | null;
}

// ---------- Historia wersji ----------

export type RevisionObject = 'project' | 'task' | 'note' | 'diagram';
export interface RevisionDto {
  id: number;
  title: string;
  content: string;
  actor: PrincipalRef | null;
  createdAt: string;
  /** Zdarzenie, które utworzyło wersję. */
  eventSeq: number | null;
  current: boolean;
}

/** Wynik cofnięcia zmiany. */
export interface RevertResultDto {
  objectType: 'project' | 'task' | 'note' | 'diagram';
  objectKey: string | null;
  message: string;
}

// ---------- Propozycje agentów (tryb draft) ----------

export const AGENT_MODES = ['full', 'draft'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];
export const AGENT_MODE_LABELS: Record<AgentMode, string> = {
  full: 'Pełny zapis',
  draft: 'Tryb draft',
};

export type ChangeRequestStatus = 'pending' | 'accepted' | 'rejected' | 'failed';
export const CHANGE_REQUEST_STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  pending: 'Oczekuje',
  accepted: 'Zaakceptowana',
  rejected: 'Odrzucona',
  failed: 'Nie udało się zastosować',
};
export interface ChangeFieldDto {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}
export interface ChangeRequestDto {
  id: string;
  agent: PrincipalRef;
  action: 'create' | 'update' | 'delete';
  objectType: 'project' | 'task' | 'note' | 'diagram';
  objectKey: string | null;
  project: ProjectRef | null;
  summary: string;
  changes: ChangeFieldDto[];
  status: ChangeRequestStatus;
  /** Obiekt zmienił się od czasu propozycji (pola z propozycji mają inne wartości niż wtedy). */
  stale: boolean;
  decidedBy: PrincipalRef | null;
  decidedAt: string | null;
  reason: string | null;
  resultKey: string | null;
  createdAt: string;
}
/** Odpowiedź API na zapis agenta w trybie draft (HTTP 202). */
export interface ProposedDto {
  proposed: true;
  changeRequest: ChangeRequestDto;
  message: string;
}
export const changeRequestListQuerySchema = z.object({
  status: z.enum(['pending', 'accepted', 'rejected', 'failed', 'all']).default('pending'),
  agent: z.uuid().optional(),
});
export const rejectChangeRequestSchema = z.object({
  reason: z.string().trim().max(500, 'Uzasadnienie może mieć najwyżej 500 znaków').optional(),
});

/** Ścieżka w aplikacji do obiektu (powiadomienia, wyszukiwarka, e-maile). */
export function objectHref(objectType: string, key: string | null): string {
  if (objectType === 'task' && key) return `/tasks?task=${encodeURIComponent(key)}`;
  if (objectType === 'note' && key) return `/notes?note=${encodeURIComponent(key)}`;
  if (objectType === 'diagram' && key) return `/diagrams/${encodeURIComponent(key)}`;
  if (objectType === 'artifact' && key) return `/artifacts/${encodeURIComponent(key)}`;
  if (objectType === 'project' && key) return `/projects/${encodeURIComponent(key)}`;
  if (objectType === 'proposal') return '/proposals';
  if ((objectType === 'chat_message' || objectType === 'chat_channel') && key)
    return `/chat/${encodeURIComponent(key)}`;
  return '/';
}
