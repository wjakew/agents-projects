import { z } from 'zod';
import type { PrincipalRef } from './domain';
import type { Role } from './index';

/** Kopia ROLES z index.ts: import wartości z ./index tworzyłby cykl (index eksportuje ten plik). */
const ROLE_VALUES = ['admin', 'member', 'viewer'] as const satisfies readonly Role[];

/*
 * Agent AI (ADR-029): wbudowany asystent, który robi w aplikacji to samo co użytkownik, w jego imieniu.
 * Zakładka Agent (rozmowy), @wzmianki w komentarzach i czacie, panel Administracja → Agent AI.
 */

export const ASSISTANT_PROVIDERS = ['anthropic', 'openai', 'deepseek', 'compatible'] as const;
export type AssistantProvider = (typeof ASSISTANT_PROVIDERS)[number];

export interface AssistantProviderInfo {
  label: string;
  hint: string;
  baseUrl: string;
  model: string;
}
export const ASSISTANT_PROVIDER_INFO: Record<AssistantProvider, AssistantProviderInfo> = {
  anthropic: {
    label: 'Claude',
    hint: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-opus-5-5',
  },
  openai: { label: 'OpenAI', hint: 'GPT', baseUrl: 'https://api.openai.com/v1', model: '' },
  deepseek: {
    label: 'DeepSeek',
    hint: 'API zgodne z OpenAI',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
  },
  compatible: {
    label: 'Zgodny z OpenAI',
    hint: 'OpenRouter, Ollama, vLLM',
    baseUrl: 'http://localhost:11434/v1',
    model: '',
  },
};

/** Podpowiedź cen (USD za milion tokenów: wejście, wyjście, odczyt z cache) dla znanych modeli. */
export const ASSISTANT_PRICE_HINTS: Record<string, [number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
};

/** Typy obiektów, z których można otworzyć rozmowę z agentem (kontekst). */
export const ASSISTANT_CONTEXT_TYPES = ['project', 'task', 'note', 'diagram', 'artifact'] as const;
export type AssistantContextType = (typeof ASSISTANT_CONTEXT_TYPES)[number];

export const ASSISTANT_RUN_STATUSES = [
  'queued',
  'running',
  'awaiting_confirmation',
  'succeeded',
  'failed',
  'cancelled',
] as const;
export type AssistantRunStatus = (typeof ASSISTANT_RUN_STATUSES)[number];
export const ASSISTANT_RUN_STATUS_LABELS: Record<AssistantRunStatus, string> = {
  queued: 'W kolejce',
  running: 'Pracuje',
  awaiting_confirmation: 'Czeka',
  succeeded: 'OK',
  failed: 'Błąd',
  cancelled: 'Przerwano',
};
export const isRunActive = (s: AssistantRunStatus) => s === 'queued' || s === 'running';

export const ASSISTANT_MESSAGE_MAX = 8000;

const message = z
  .string({ error: 'Napisz wiadomość' })
  .trim()
  .min(1, 'Napisz wiadomość')
  .max(ASSISTANT_MESSAGE_MAX, `Wiadomość może mieć najwyżej ${ASSISTANT_MESSAGE_MAX} znaków`);

export const assistantContextSchema = z.object({
  type: z.enum(ASSISTANT_CONTEXT_TYPES, { error: 'Nieznany typ obiektu' }),
  key: z.string().trim().min(1).max(40),
});
export type AssistantContext = z.infer<typeof assistantContextSchema>;

export const createAssistantConversationSchema = z.object({
  message,
  context: assistantContextSchema.optional(),
});
export type CreateAssistantConversationInput = z.infer<typeof createAssistantConversationSchema>;

export const sendAssistantMessageSchema = z.object({ message });
export type SendAssistantMessageInput = z.infer<typeof sendAssistantMessageSchema>;

export const updateAssistantConversationSchema = z
  .object({
    title: z.string().trim().min(1, 'Podaj nazwę').max(200, 'Nazwa może mieć najwyżej 200 znaków').optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.archived !== undefined, 'Podaj nazwę albo archived');
export type UpdateAssistantConversationInput = z.infer<typeof updateAssistantConversationSchema>;

export const confirmAssistantRunSchema = z.object({
  callId: z.string().min(1).max(200),
  approve: z.boolean({ error: 'Podaj approve: true albo false' }),
});
export type ConfirmAssistantRunInput = z.infer<typeof confirmAssistantRunSchema>;

export const assistantListQuerySchema = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(200).optional(),
});

// ---------- Treść rozmowy ----------

export interface AssistantObjectRef {
  type: string;
  key: string;
  title: string;
  status?: string | null;
}

export type AssistantToolStatus = 'running' | 'ok' | 'error' | 'needs_confirmation' | 'rejected';

/** Blok wiadomości agenta: tekst, krok narzędzia, prośba o potwierdzenie albo błąd. */
export type AssistantBlock =
  | { type: 'text'; text: string }
  | {
      type: 'tool';
      callId: string;
      tool: string;
      label: string;
      status: AssistantToolStatus;
      write: boolean;
      summary?: string;
      object?: AssistantObjectRef | null;
    }
  | {
      type: 'confirm';
      callId: string;
      tool: string;
      title: string;
      detail: string;
      status: 'pending' | 'approved' | 'rejected';
    }
  | { type: 'error'; message: string };

export interface AssistantMessageDto {
  id: string;
  role: 'user' | 'assistant';
  runId: string | null;
  content: AssistantBlock[];
  createdAt: string;
}

export interface AssistantUsageDto {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface AssistantRunDto {
  id: string;
  trigger: 'chat' | 'mention';
  status: AssistantRunStatus;
  conversationId: string | null;
  model: string | null;
  steps: number;
  writes: number;
  usage: AssistantUsageDto;
  latencyMs: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface AssistantConversationDto {
  id: string;
  title: string;
  context: AssistantContext | null;
  source: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  /** Stan ostatniego przebiegu (np. czeka na potwierdzenie). */
  lastRunStatus: AssistantRunStatus | null;
}

export interface AssistantConversationDetailDto extends AssistantConversationDto {
  messages: AssistantMessageDto[];
  /** Przebieg w toku albo czekający na potwierdzenie (do wznowienia strumienia). */
  activeRun: AssistantRunDto | null;
}

export interface AssistantStartDto {
  conversation: AssistantConversationDto;
  message: AssistantMessageDto;
  run: AssistantRunDto;
}

/** Stan Agenta AI dla zalogowanej osoby. */
export interface AssistantStatusDto {
  enabled: boolean;
  /** Ta osoba może używać zakładki Agent. */
  available: boolean;
  /** Dlaczego niedostępny (wyłączony, rola, budżet). */
  reason: string | null;
  name: string;
  principalId: string | null;
  provider: AssistantProvider;
  model: string;
  readOnly: boolean;
  mentionsEnabled: boolean;
  limit: { daily: number; usedToday: number };
}

/** Zdarzenia strumienia przebiegu (SSE GET /assistant/runs/{id}/stream). */
export type AssistantRunEvent =
  | { type: 'run.started'; runId: string }
  | { type: 'text.delta'; text: string }
  | {
      type: 'tool.started';
      callId: string;
      tool: string;
      label: string;
      write: boolean;
    }
  | {
      type: 'tool.finished';
      callId: string;
      status: AssistantToolStatus;
      summary: string;
      object?: AssistantObjectRef | null;
    }
  | { type: 'confirm.required'; callId: string; tool: string; title: string; detail: string }
  | { type: 'run.finished'; run: AssistantRunDto; message: AssistantMessageDto | null };

/** Etykiety kroków w interfejsie: co agent robi. */
export const ASSISTANT_TOOL_LABELS: Record<string, string> = {
  list_projects: 'Przeglądam projekty',
  get_project: 'Czytam projekt',
  create_project: 'Zakładam projekt',
  update_project: 'Zmieniam projekt',
  delete_project: 'Przenoszę projekt do kosza',
  search_tasks: 'Szukam zadań',
  get_task: 'Czytam zadanie',
  create_task: 'Zakładam zadanie',
  update_task: 'Zmieniam zadanie',
  delete_task: 'Przenoszę zadanie do kosza',
  search_notes: 'Szukam notatek',
  get_note: 'Czytam notatkę',
  add_note: 'Tworzę notatkę',
  update_note: 'Zmieniam notatkę',
  delete_note: 'Przenoszę notatkę do kosza',
  list_diagrams: 'Przeglądam diagramy',
  get_diagram: 'Czytam diagram',
  create_diagram: 'Rysuję diagram',
  edit_diagram: 'Zmieniam diagram',
  delete_diagram: 'Przenoszę diagram do kosza',
  list_people: 'Sprawdzam osoby',
  search_people: 'Szukam osoby',
  list_artifacts: 'Przeglądam artefakty',
  get_artifact: 'Czytam artefakt',
  create_artifact: 'Tworzę artefakt',
  update_artifact: 'Zmieniam artefakt',
  delete_artifact: 'Przenoszę artefakt do kosza',
  list_comments: 'Czytam komentarze',
  add_comment: 'Piszę komentarz',
  list_notifications: 'Sprawdzam powiadomienia',
  mark_notifications_read: 'Oznaczam powiadomienia',
  search: 'Szukam',
  list_labels: 'Sprawdzam etykiety',
  list_chat_channels: 'Przeglądam kanały czatu',
  read_chat: 'Czytam czat',
  read_chat_thread: 'Czytam wątek',
  post_chat_message: 'Piszę na czacie',
  react_chat_message: 'Dodaję reakcję',
  attach_file: 'Dołączam plik',
};
export const assistantToolLabel = (tool: string) => ASSISTANT_TOOL_LABELS[tool] ?? tool;

// ---------- Administracja ----------

const usd = (label: string) =>
  z.coerce
    .number({ error: `${label}: podaj liczbę` })
    .min(0, `${label}: nie może być ujemny`)
    .max(1_000_000, `${label}: za duża wartość`);
const int = (label: string, min: number, max: number) =>
  z.coerce
    .number({ error: `${label}: podaj liczbę` })
    .int(`${label}: podaj liczbę całkowitą`)
    .min(min, `${label}: najmniej ${min}`)
    .max(max, `${label}: najwyżej ${max}`);

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Podaj adres http:// albo https://');

/** Dane połączenia: używane przy zapisie i przy teście przed zapisem. */
export const assistantConnectionSchema = z.object({
  provider: z.enum(ASSISTANT_PROVIDERS, { error: 'Wybierz dostawcę' }),
  model: z.string().trim().min(1, 'Wybierz model').max(200),
  /** Pusty = adres domyślny dostawcy. */
  baseUrl: httpUrl.or(z.literal('')).nullable().optional(),
  /** Nowy klucz; brak albo pusty = bez zmiany zapisanego. */
  apiKey: z.string().trim().max(500).optional(),
});
export type AssistantConnectionInput = z.infer<typeof assistantConnectionSchema>;

export const updateAssistantSettingsSchema = assistantConnectionSchema.extend({
  enabled: z.boolean(),
  displayName: z
    .string()
    .trim()
    .min(2, 'Nazwa musi mieć co najmniej 2 znaki')
    .max(40, 'Nazwa może mieć najwyżej 40 znaków')
    .regex(/^[\p{L}\p{N} ._-]+$/u, 'Nazwa może zawierać litery, cyfry, spacje, kropki i myślniki'),
  instructions: z.string().max(4000, 'Instrukcje mogą mieć najwyżej 4000 znaków'),
  allowedRoles: z.array(z.enum(ROLE_VALUES)).max(3),
  mentionsEnabled: z.boolean(),
  answerAgents: z.boolean(),
  monthlyBudgetUsd: usd('Budżet'),
  dailyRequestsPerUser: int('Limit dzienny', 0, 100_000),
  maxSteps: int('Kroki na przebieg', 1, 50),
  maxWritesPerRun: int('Zapisy na przebieg', 0, 200),
  priceInputUsd: usd('Cena wejścia'),
  priceOutputUsd: usd('Cena wyjścia'),
  priceCachedUsd: usd('Cena z cache'),
  retentionDays: int('Przechowywanie', 1, 3650),
  /** true = usuń zapisany klucz. */
  clearApiKey: z.boolean().optional(),
});
export type UpdateAssistantSettingsInput = z.infer<typeof updateAssistantSettingsSchema>;

export interface AssistantSettingsDto {
  enabled: boolean;
  provider: AssistantProvider;
  model: string;
  baseUrl: string | null;
  apiKeySet: boolean;
  apiKeyHint: string | null;
  displayName: string;
  instructions: string;
  allowedRoles: Role[];
  mentionsEnabled: boolean;
  answerAgents: boolean;
  monthlyBudgetUsd: number;
  dailyRequestsPerUser: number;
  maxSteps: number;
  maxWritesPerRun: number;
  priceInputUsd: number;
  priceOutputUsd: number;
  priceCachedUsd: number;
  retentionDays: number;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  monthCostUsd: number;
  principalId: string | null;
  updatedAt: string | null;
}

export interface AssistantTestResultDto {
  ok: boolean;
  model: string;
  latencyMs: number;
  tools: boolean;
  message: string;
}

export interface AssistantModelsDto {
  models: { id: string; name: string }[];
}

export const assistantUsageQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
});

export interface AssistantAdminUsageDto {
  days: number;
  totals: {
    runs: number;
    chatRuns: number;
    mentionRuns: number;
    inputTokens: number;
    cachedTokens: number;
    outputTokens: number;
    costUsd: number;
    toolCalls: number;
    writes: number;
    errors: number;
    p95Ms: number | null;
  };
  monthCostUsd: number;
  monthlyBudgetUsd: number;
  daily: { day: string; runs: number; costUsd: number; tokens: number }[];
  users: { user: PrincipalRef; runs: number; costUsd: number; usedToday: number }[];
  tools: { tool: string; calls: number; errors: number }[];
}

export const assistantAdminRunsQuerySchema = z.object({
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(ASSISTANT_RUN_STATUSES).optional(),
  trigger: z.enum(['chat', 'mention']).optional(),
  /** ?errors=true; z.coerce.boolean zamieniłby też „false” na true. */
  errors: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
});

export interface AssistantAdminRunDto extends AssistantRunDto {
  requestedBy: PrincipalRef | null;
  /** Gdzie: tytuł rozmowy albo obiekt wzmianki. */
  where: string;
  objectType: string | null;
  objectKey: string | null;
}

export interface AssistantAdminRunDetailDto extends AssistantAdminRunDto {
  toolCalls: {
    tool: string;
    status: string;
    summary: string;
    write: boolean;
    /** Argumenty tylko przy wzmiankach (publicznych); w prywatnych rozmowach null. */
    args: unknown;
    durationMs: number | null;
    createdAt: string;
  }[];
  /** Treść odpowiedzi tylko przy wzmiankach. */
  reply: string | null;
}
