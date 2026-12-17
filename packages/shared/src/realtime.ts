import { z } from 'zod';
import type { EventDto } from './agents';
import { CHAT_EVENT_LABELS, CHAT_EVENT_TYPES, type ChatEventType } from './chat';
import { NOTIFICATION_TYPES, type NotificationDto, type NotificationType } from './collab';
import { type ProjectRef, projectKeySchema } from './domain';

// ---------- Typy zdarzeń (feed, SSE, webhooki) ----------

export const FEED_EVENT_TYPES = [
  'project.created',
  'project.updated',
  'project.deleted',
  'project.restored',
  'task.created',
  'task.updated',
  'task.status_changed',
  'task.assigned',
  'task.deleted',
  'task.restored',
  'note.created',
  'note.updated',
  'note.deleted',
  'note.restored',
  'diagram.created',
  'diagram.updated',
  'diagram.deleted',
  'diagram.restored',
  'artifact.created',
  'artifact.updated',
  'artifact.deleted',
  'artifact.restored',
  'attachment.added',
  'attachment.deleted',
  'comment.created',
  'comment.updated',
  'comment.deleted',
  'proposal.created',
  'proposal.accepted',
  'proposal.rejected',
  'proposal.failed',
] as const;
export type FeedEventType = (typeof FEED_EVENT_TYPES)[number];

export const EVENT_TYPE_LABELS: Record<FeedEventType, string> = {
  'project.created': 'Nowy projekt',
  'project.updated': 'Zmiana projektu',
  'project.deleted': 'Projekt w koszu',
  'project.restored': 'Projekt przywrócony',
  'task.created': 'Nowe zadanie',
  'task.updated': 'Edycja zadania',
  'task.status_changed': 'Zmiana statusu zadania',
  'task.assigned': 'Zmiana osoby przypisanej',
  'task.deleted': 'Zadanie w koszu',
  'task.restored': 'Zadanie przywrócone',
  'note.created': 'Nowa notatka',
  'note.updated': 'Edycja notatki',
  'note.deleted': 'Notatka w koszu',
  'note.restored': 'Notatka przywrócona',
  'diagram.created': 'Nowy diagram',
  'diagram.updated': 'Zmiana diagramu',
  'diagram.deleted': 'Diagram w koszu',
  'diagram.restored': 'Diagram przywrócony',
  'artifact.created': 'Nowy artefakt',
  'artifact.updated': 'Zmiana artefaktu',
  'artifact.deleted': 'Artefakt w koszu',
  'artifact.restored': 'Artefakt przywrócony',
  'attachment.added': 'Dodany plik',
  'attachment.deleted': 'Plik w koszu',
  'comment.created': 'Nowy komentarz',
  'comment.updated': 'Edycja komentarza',
  'comment.deleted': 'Komentarz usunięty',
  'proposal.created': 'Propozycja agenta',
  'proposal.accepted': 'Propozycja zaakceptowana',
  'proposal.rejected': 'Propozycja odrzucona',
  'proposal.failed': 'Propozycja nieudana',
};

/**
 * Powiadomienia agenta w webhookach (ADR-024): @wzmianka, przypisanie, komentarz, propozycja, decyzja.
 * Trzeba je wskazać jawnie w eventTypes (pusta lista to tylko zdarzenia z dziennika).
 */
export const WEBHOOK_NOTIFICATION_TYPES = NOTIFICATION_TYPES.map(
  (t) => `notification.${t}` as const,
) as readonly `notification.${NotificationType}`[];
export type WebhookNotificationType = `notification.${NotificationType}`;

export const WEBHOOK_EVENT_TYPES = [
  ...FEED_EVENT_TYPES,
  ...CHAT_EVENT_TYPES,
  ...WEBHOOK_NOTIFICATION_TYPES,
] as readonly [
  FeedEventType | ChatEventType | WebhookNotificationType,
  ...(FeedEventType | ChatEventType | WebhookNotificationType)[],
];
/** Zdarzenia czatu (ADR-028), jak powiadomienia, trzeba wskazać jawnie w eventTypes. */
export type WebhookEventType = FeedEventType | ChatEventType | WebhookNotificationType;

export const WEBHOOK_NOTIFICATION_LABELS: Record<WebhookNotificationType, string> = {
  'notification.mention': 'Wzmianka o agencie',
  'notification.assigned': 'Przypisanie zadania agentowi',
  'notification.comment': 'Komentarz pod zadaniem agenta',
  'notification.proposal': 'Propozycja do przeglądu',
  'notification.proposal_decided': 'Decyzja o propozycji agenta',
};

/** Etykiety wszystkich typów webhooka (zmiany i powiadomienia). */
export const WEBHOOK_EVENT_LABELS: Record<WebhookEventType, string> = {
  ...EVENT_TYPE_LABELS,
  ...CHAT_EVENT_LABELS,
  ...WEBHOOK_NOTIFICATION_LABELS,
};

export const isNotificationEventType = (t: string): t is WebhookNotificationType =>
  t.startsWith('notification.') && (NOTIFICATION_TYPES as readonly string[]).includes(t.slice(13));

/** Zdarzenie na żywo (SSE): to samo co w GET /events. */
export type LiveEventDto = EventDto;

// ---------- Webhooki ----------

const urlSchema = z
  .string({ error: 'Podaj adres URL' })
  .trim()
  .max(2000, 'Adres URL może mieć najwyżej 2000 znaków')
  .pipe(z.url({ protocol: /^https?$/, error: 'Podaj adres http(s)://…' }));

const eventTypesSchema = z
  .array(z.enum(WEBHOOK_EVENT_TYPES, { error: 'Nieznany typ zdarzenia' }))
  .max(WEBHOOK_EVENT_TYPES.length)
  .transform((v) => [...new Set(v)]);

export const createWebhookSchema = z.object({
  /** Tylko administrator w aplikacji: agent, do którego należy webhook. Agent zakłada webhook dla siebie. */
  agentId: z.uuid('Nieprawidłowy agent').optional(),
  url: urlSchema,
  description: z.string().trim().max(200, 'Opis może mieć najwyżej 200 znaków').default(''),
  /** Pusta lista: wszystkie zdarzenia z dziennika (bez notification.* i chat_*, te trzeba wskazać). */
  eventTypes: eventTypesSchema.default([]),
  /** Pusta lista: cały zakres agenta. */
  projectKeys: z.array(projectKeySchema).max(100).default([]),
  includeOwn: z.boolean().default(false),
});
export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;

export const updateWebhookSchema = z
  .object({
    url: urlSchema.optional(),
    description: z.string().trim().max(200, 'Opis może mieć najwyżej 200 znaków').optional(),
    eventTypes: eventTypesSchema.optional(),
    projectKeys: z.array(projectKeySchema).max(100).optional(),
    includeOwn: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Brak zmian do zapisania');
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;

export type DeliveryStatus = 'pending' | 'succeeded' | 'failed';

export interface WebhookDto {
  id: string;
  agentId: string;
  url: string;
  description: string;
  eventTypes: WebhookEventType[];
  projects: ProjectRef[];
  includeOwn: boolean;
  active: boolean;
  /** Powód automatycznego wyłączenia (np. seria nieudanych dostarczeń). */
  disabledReason: string | null;
  createdAt: string;
  lastDelivery: { status: DeliveryStatus; at: string; responseStatus: number | null } | null;
}
export interface CreatedWebhookDto {
  webhook: WebhookDto;
  /** Sekret podpisu (whsec_…): pokazywany tylko przy tworzeniu i rotacji. */
  secret: string;
}
export interface WebhookDeliveryDto {
  id: string;
  eventSeq: number | null;
  eventType: string;
  objectKey: string | null;
  status: DeliveryStatus;
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
}

/** Treść żądania webhooka. Podpis: X-AP-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>. */
export interface WebhookPayload {
  id: string;
  type: string;
  createdAt: string;
  webhookId: string;
  /** Zdarzenie z dziennika; null dla pingu testowego i powiadomień. */
  event: EventDto | null;
  /** Powiadomienie agenta (type = notification.*); null w pozostałych przypadkach. */
  notification: NotificationDto | null;
}

// ---------- Użycie API (dashboard agenta) ----------

export const usageQuerySchema = z.object({
  days: z.coerce
    .number()
    .pipe(z.union([z.literal(1), z.literal(7), z.literal(30)]))
    .default(1),
});
export type UsageQuery = z.infer<typeof usageQuerySchema>;

export interface UsagePointDto {
  /** Początek przedziału (godzina dla 1 dnia, dzień dla 7 i 30 dni). */
  at: string;
  calls: number;
  errors: number;
}
export interface AgentUsageDto {
  days: number;
  calls: number;
  errors: number;
  changes: number;
  series: UsagePointDto[];
  byKey: { keyId: string; prefix: string; name: string; calls: number; errors: number }[];
  recentErrors: {
    at: string;
    method: string;
    path: string;
    status: number;
    detail: string;
    keyPrefix: string | null;
  }[];
  webhooks: { succeeded: number; failed: number; pending: number };
  /** Błędy w okresie wg klasy odpowiedzi: 4xx (klient) i 5xx (serwer). */
  errorsByClass: { client: number; server: number };
}
