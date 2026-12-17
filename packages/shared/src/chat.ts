import { z } from 'zod';
import type { PrincipalRef, ProjectRef, TaskStatus } from './domain';

/*
 * Czat i Tablica (ADR-028): globalne kanały rozmów i tablica postów dla wszystkich ludzi oraz agentów
 * z uprawnieniem „Czat”. Te same endpointy obsługują przeglądarkę, aplikację mobilną i agentów (REST, MCP).
 */

export const CHAT_CHANNEL_KINDS = ['wall', 'channel'] as const;
export type ChatChannelKind = (typeof CHAT_CHANNEL_KINDS)[number];

/** Kanały tworzone przy pierwszym użyciu czatu. */
export const CHAT_WALL_SLUG = 'tablica';
export const CHAT_DEFAULT_CHANNEL = 'ogolny';

export const CHAT_LIMITS = {
  body: 8000,
  title: 200,
  channelName: 60,
  topic: 300,
  /** Najwięcej odnośników do obiektów (#WEB-12) zapisanych z jednej wiadomości. */
  refs: 20,
  page: 100,
} as const;

/** Reakcje: stały zestaw kodów zamiast emoji (ten sam wygląd w przeglądarce, na iPhonie i w API). */
export const CHAT_REACTIONS = ['like', 'done', 'eyes', 'question', 'celebrate', 'blocked'] as const;
export type ChatReaction = (typeof CHAT_REACTIONS)[number];
export const CHAT_REACTION_LABELS: Record<ChatReaction, string> = {
  like: 'Lubię',
  done: 'Zrobione',
  eyes: 'Patrzę',
  question: 'Pytanie',
  celebrate: 'Brawo',
  blocked: 'Blokada',
};

/** Skąd przyszła wiadomość: pokazywane przy autorze („przez API”). */
export const CHAT_SOURCES = ['web', 'mobile', 'api', 'mcp'] as const;
export type ChatSource = (typeof CHAT_SOURCES)[number];

// ---------- Odnośniki do obiektów: #WEB, #WEB-12, #T-3, #N-8, #D-4, #A-5 ----------

export const CHAT_REF_TYPES = ['project', 'task', 'note', 'diagram', 'artifact'] as const;
export type ChatRefType = (typeof CHAT_REF_TYPES)[number];

export interface ChatRefToken {
  type: ChatRefType;
  key: string;
}

/** Typ obiektu z klucza: prefiks N/D/A to notatka, diagram, artefakt; inny klucz z numerem to zadanie. */
export function chatRefType(key: string): ChatRefType {
  if (!key.includes('-')) return 'project';
  const prefix = key.slice(0, key.indexOf('-'));
  if (prefix === 'N') return 'note';
  if (prefix === 'D') return 'diagram';
  if (prefix === 'A') return 'artifact';
  return 'task';
}

const REF_RE = /(^|[^\p{L}\p{N}_/#&-])#([A-Z][A-Z0-9]{0,9}(?:-\d{1,9})?)(?![\p{L}\p{N}_-])/gu;

/**
 * Odnośniki #KLUCZ w treści (wielkimi literami, jak klucze w aplikacji). Pomija bloki i fragmenty kodu,
 * kotwice w adresach (x.pl/#WEB) i nagłówki markdown (# Tytuł ma spację). Bez powtórzeń, w kolejności.
 */
export function findChatRefs(text: string, limit: number = CHAT_LIMITS.refs): ChatRefToken[] {
  const plain = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const out: ChatRefToken[] = [];
  const seen = new Set<string>();
  for (const m of plain.matchAll(REF_RE)) {
    const key = m[2]!;
    // Projekt ma co najmniej 2 znaki; pojedyncza litera bez numeru to nie klucz.
    if (!key.includes('-') && key.length < 2) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: chatRefType(key), key });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- Wejście (walidacja) ----------

const bodySchema = z
  .string({ error: 'Wpisz treść wiadomości' })
  .trim()
  .min(1, 'Wpisz treść wiadomości')
  .max(CHAT_LIMITS.body, `Wiadomość może mieć najwyżej ${CHAT_LIMITS.body} znaków`);

const titleSchema = z
  .string()
  .trim()
  .max(CHAT_LIMITS.title, `Tytuł może mieć najwyżej ${CHAT_LIMITS.title} znaków`)
  .transform((v) => v || null);

export const createChatMessageSchema = z.object({
  body: bodySchema,
  /** Tylko posty na Tablicy (bez odpowiedzi). */
  title: titleSchema.nullish(),
  /** Odpowiedź w wątku: id wiadomości głównej z tego samego kanału. */
  parentId: z.uuid('Nieprawidłowa wiadomość nadrzędna').nullish(),
});
export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;

export const updateChatMessageSchema = z.object({
  body: bodySchema,
  title: titleSchema.nullish(),
});
export type UpdateChatMessageInput = z.infer<typeof updateChatMessageSchema>;

export const chatMessageListQuerySchema = z
  .object({
    /** Starsze niż ta wiadomość (przewijanie w górę). */
    before: z.uuid('Nieprawidłowy kursor').optional(),
    /** Nowsze niż ta wiadomość (dociąganie po przerwie). */
    after: z.uuid('Nieprawidłowy kursor').optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(CHAT_LIMITS.page, `Limit to najwyżej ${CHAT_LIMITS.page}`)
      .default(50),
  })
  .refine((q) => !(q.before && q.after), 'Podaj before albo after, nie oba');
export type ChatMessageListQuery = z.infer<typeof chatMessageListQuerySchema>;

export const chatSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Nieprawidłowa nazwa kanału');

/** Nazwa kanału jako adres: małe litery bez polskich znaków, myślniki zamiast spacji. */
export function chatSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export const createChatChannelSchema = z.object({
  name: z
    .string({ error: 'Podaj nazwę kanału' })
    .trim()
    .min(2, 'Nazwa kanału musi mieć co najmniej 2 znaki')
    .max(CHAT_LIMITS.channelName, `Nazwa kanału może mieć najwyżej ${CHAT_LIMITS.channelName} znaków`)
    .refine((n) => chatSlug(n).length >= 2, 'Nazwa musi zawierać litery lub cyfry'),
  topic: z
    .string()
    .trim()
    .max(CHAT_LIMITS.topic, `Opis może mieć najwyżej ${CHAT_LIMITS.topic} znaków`)
    .default(''),
});
export type CreateChatChannelInput = z.infer<typeof createChatChannelSchema>;

export const updateChatChannelSchema = z
  .object({
    name: createChatChannelSchema.shape.name.optional(),
    topic: z
      .string()
      .trim()
      .max(CHAT_LIMITS.topic, `Opis może mieć najwyżej ${CHAT_LIMITS.topic} znaków`)
      .optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Brak zmian do zapisania');
export type UpdateChatChannelInput = z.infer<typeof updateChatChannelSchema>;

export const chatReactionSchema = z.enum(CHAT_REACTIONS, { error: 'Nieznana reakcja' });

export const markChatReadSchema = z.object({
  /** Ostatnia przeczytana wiadomość; bez niej: wszystko do teraz. */
  messageId: z.uuid('Nieprawidłowa wiadomość').optional(),
});

// ---------- Odpowiedzi API ----------

export interface ChatChannelDto {
  id: string;
  slug: string;
  name: string;
  topic: string;
  kind: ChatChannelKind;
  createdBy: PrincipalRef | null;
  createdAt: string;
  archived: boolean;
  /** Nieprzeczytane wiadomości innych osób od ostatniego znacznika przeczytania. */
  unread: number;
  /** W tym: wzmianki o mnie. */
  mentions: number;
  lastMessageAt: string | null;
  /** Czy mogę zmienić nazwę, opis, archiwizować i przypinać (twórca albo administrator). */
  canManage: boolean;
}

export interface ChatRefDto {
  type: ChatRefType;
  key: string;
  /** false: obiekt w koszu albo poza moim zakresem; wtedy bez tytułu i szczegółów. */
  available: boolean;
  title: string | null;
  /** Zadanie: aktualny status. */
  status: TaskStatus | null;
  project: ProjectRef | null;
}

export interface ChatReactionDto {
  code: ChatReaction;
  count: number;
  /** Czy reakcja jest moja. */
  mine: boolean;
  /** Pierwsze osoby, do podpowiedzi „Anna, Hermes i 3 inne”. */
  by: string[];
}

export interface ChatMessageDto {
  id: string;
  channel: { slug: string; name: string; kind: ChatChannelKind };
  parentId: string | null;
  author: PrincipalRef | null;
  title: string | null;
  /** Markdown; pusty dla usuniętej wiadomości. */
  body: string;
  mentions: PrincipalRef[];
  refs: ChatRefDto[];
  reactions: ChatReactionDto[];
  replyCount: number;
  lastReplyAt: string | null;
  /** Ostatni autorzy odpowiedzi (do 3), do podglądu wątku. */
  replyAuthors: PrincipalRef[];
  pinned: { by: PrincipalRef | null; at: string } | null;
  source: ChatSource;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
}

export interface ChatMessagePageDto {
  /** Od najstarszej do najnowszej. */
  items: ChatMessageDto[];
  /** Są kolejne wiadomości w kierunku zapytania: bez kursora i z before starsze (before = id pierwszej), z after nowsze. */
  hasMore: boolean;
  /** Mój znacznik przeczytania w kanale w chwili zapytania (linia „Nowe”). */
  lastReadAt: string | null;
}

export interface ChatUnreadDto {
  unread: number;
  mentions: number;
}

/** Zdarzenia czatu w SSE i webhookach (webhook dostaje je tylko wskazane jawnie w eventTypes). */
export const CHAT_EVENT_TYPES = [
  'chat_message.created',
  'chat_message.updated',
  'chat_message.deleted',
  'chat_message.reacted',
  'chat_message.pinned',
  'chat_channel.created',
  'chat_channel.updated',
] as const;
export type ChatEventType = (typeof CHAT_EVENT_TYPES)[number];
export const CHAT_EVENT_LABELS: Record<ChatEventType, string> = {
  'chat_message.created': 'Nowa wiadomość w czacie',
  'chat_message.updated': 'Edycja wiadomości w czacie',
  'chat_message.deleted': 'Wiadomość w czacie usunięta',
  'chat_message.reacted': 'Reakcja na wiadomość w czacie',
  'chat_message.pinned': 'Przypięcie wiadomości w czacie',
  'chat_channel.created': 'Nowy kanał czatu',
  'chat_channel.updated': 'Zmiana kanału czatu',
};
export const isChatEventType = (t: string): t is ChatEventType =>
  (CHAT_EVENT_TYPES as readonly string[]).includes(t);
