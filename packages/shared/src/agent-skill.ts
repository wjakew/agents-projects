import {
  AGENT_ACTION_LABELS,
  AGENT_ACTIONS,
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCE_LABELS,
  AGENT_RESOURCES,
  type AgentAction,
  type AgentPermissions,
  type AgentResource,
  type AgentScopeDto,
  type CapabilityDto,
  permissionsSummary,
  scopeSummary,
} from './agents';
import { ARTIFACT_LIMITS } from './artifacts';
import type { AgentMode } from './collab';

/*
 * Pakiet startowy agenta (ADR-020): skill w formacie Agent Skills (SKILL.md + references/), prompt
 * startowy i konfiguracja połączenia. Generowany z danych agenta, więc opisuje dokładnie jego
 * uprawnienia. Ten sam kod buduje zip w przeglądarce (z kluczem, który nie wraca na serwer)
 * i odpowiada na GET /me/skill (bez klucza).
 */

// ---------- Katalog możliwości ----------

interface Capability {
  id: string;
  kind: 'rest' | 'mcp';
  call: string;
  /** null = zawsze dostępne. */
  need: [AgentResource, AgentAction] | null;
  /** Wystarczy dowolne z tych uprawnień (np. komentarze, feed). */
  any?: [AgentResource, AgentAction][];
  /** Wymaga ustawienia agenta włączanego przez administratora (np. samodzielne webhooki). */
  flag?: 'selfWebhooks';
  summary: string;
}

const READS: [AgentResource, AgentAction][] = (
  ['projects', 'tasks', 'notes', 'diagrams', 'artifacts'] as const
).map((r) => [r, 'read']);

const CAPS: Capability[] = [
  // Tożsamość i samosprawdzenie
  {
    id: 'health',
    kind: 'rest',
    call: 'GET /api/v1/health/agent',
    need: null,
    summary: 'Stan usługi (baza, Redis), ważność klucza i ostrzeżenia',
  },
  {
    id: 'me',
    kind: 'rest',
    call: 'GET /api/v1/me',
    need: null,
    summary: 'Tożsamość, uprawnienia, zakres, tryb zapisu',
  },
  {
    id: 'me-permissions',
    kind: 'rest',
    call: 'GET /api/v1/me/permissions',
    need: null,
    summary:
      'Macierz uprawnień i lista możliwości; ?check=tasks:update&object=WEB-12 sprawdza konkretną akcję i obiekt',
  },
  {
    id: 'me-skill',
    kind: 'rest',
    call: 'GET /api/v1/me/skill',
    need: null,
    summary: 'Aktualna wersja tego skilla (markdown) po zmianie uprawnień',
  },
  {
    id: 'me-skill-version',
    kind: 'rest',
    call: 'GET /api/v1/me/skill/version',
    need: null,
    summary: 'Czy Twój skill jest aktualny (?current=<wersja z pliku VERSION>)',
  },
  {
    id: 'me-skill-bundle',
    kind: 'rest',
    call: 'GET /api/v1/me/skill/bundle',
    need: null,
    summary: 'Pliki aktualnego skilla (JSON) do nadpisania lokalnej kopii',
  },
  {
    id: 'me-activity',
    kind: 'rest',
    call: 'GET /api/v1/me/activity?after=<cursor>',
    need: null,
    summary:
      'Twoja skrzynka: @wzmianki, powiadomienia, przypisane zadania, przeglądy, zmiany przy Twoich obiektach, propozycje i nextActions',
  },
  { id: 'mcp-health', kind: 'mcp', call: 'health', need: null, summary: 'Stan usługi i ważność klucza' },
  {
    id: 'mcp-activity',
    kind: 'mcp',
    call: 'my_activity',
    need: null,
    summary: 'Skrzynka: wzmianki, zadania, przeglądy, zmiany przy Twoich obiektach i następne kroki',
  },
  { id: 'mcp-whoami', kind: 'mcp', call: 'whoami', need: null, summary: 'Tożsamość, uprawnienia i zakres' },
  {
    id: 'mcp-skill',
    kind: 'mcp',
    call: 'skill_version, get_skill_bundle',
    need: null,
    summary: 'Sprawdzenie i pobranie aktualnej wersji skilla',
  },
  {
    id: 'mcp-check',
    kind: 'mcp',
    call: 'check_permissions',
    need: null,
    summary: 'Czy mogę wykonać akcję (opcjonalnie na konkretnym obiekcie)',
  },
  // Projekty
  {
    id: 'projects-list',
    kind: 'rest',
    call: 'GET /api/v1/projects',
    need: ['projects', 'read'],
    summary: 'Projekty w zakresie',
  },
  {
    id: 'projects-get',
    kind: 'rest',
    call: 'GET /api/v1/projects/{key}',
    need: ['projects', 'read'],
    summary: 'Projekt z liderem i członkami',
  },
  {
    id: 'projects-files',
    kind: 'rest',
    call: 'GET /api/v1/projects/{key}/attachments',
    need: ['files', 'read'],
    summary: 'Pliki projektu',
  },
  {
    id: 'projects-create',
    kind: 'rest',
    call: 'POST /api/v1/projects',
    need: ['projects', 'create'],
    summary: 'Nowy projekt (klucz 2–10 znaków A–Z/cyfry)',
  },
  {
    id: 'projects-update',
    kind: 'rest',
    call: 'PATCH /api/v1/projects/{key}',
    need: ['projects', 'update'],
    summary: 'Nazwa, opis, lider, członkowie, status',
  },
  {
    id: 'projects-delete',
    kind: 'rest',
    call: 'DELETE /api/v1/projects/{key}',
    need: ['projects', 'delete'],
    summary: 'Projekt do kosza',
  },
  {
    id: 'mcp-projects',
    kind: 'mcp',
    call: 'list_projects, get_project',
    need: ['projects', 'read'],
    summary: 'Projekty; get_project dołącza zadania i notatki',
  },
  {
    id: 'mcp-projects-create',
    kind: 'mcp',
    call: 'create_project',
    need: ['projects', 'create'],
    summary: 'Nowy projekt',
  },
  {
    id: 'mcp-projects-update',
    kind: 'mcp',
    call: 'update_project',
    need: ['projects', 'update'],
    summary: 'Zmiana projektu',
  },
  {
    id: 'mcp-projects-delete',
    kind: 'mcp',
    call: 'delete_project',
    need: ['projects', 'delete'],
    summary: 'Projekt do kosza',
  },
  // Zadania
  {
    id: 'tasks-list',
    kind: 'rest',
    call: 'GET /api/v1/tasks',
    need: ['tasks', 'read'],
    summary: 'Filtry: project, assignee (me|none|uuid), status, label, due (overdue|week|none), parent, q',
  },
  {
    id: 'tasks-get',
    kind: 'rest',
    call: 'GET /api/v1/tasks/{key}',
    need: ['tasks', 'read'],
    summary: 'Zadanie z podzadaniami i plikami',
  },
  {
    id: 'tasks-create',
    kind: 'rest',
    call: 'POST /api/v1/tasks',
    need: ['tasks', 'create'],
    summary: 'Nowe zadanie: title, projectKey, status, assigneeId, priority, dueDate, labels, parentKey',
  },
  {
    id: 'tasks-update',
    kind: 'rest',
    call: 'PATCH /api/v1/tasks/{key}',
    need: ['tasks', 'update'],
    summary: 'Zmiana pól zadania (tylko zmieniane pola)',
  },
  {
    id: 'tasks-delete',
    kind: 'rest',
    call: 'DELETE /api/v1/tasks/{key}',
    need: ['tasks', 'delete'],
    summary: 'Zadanie do kosza',
  },
  {
    id: 'labels',
    kind: 'rest',
    call: 'GET /api/v1/labels',
    need: ['tasks', 'read'],
    summary: 'Etykiety z liczbą zadań',
  },
  {
    id: 'mcp-tasks',
    kind: 'mcp',
    call: 'search_tasks, get_task, list_labels',
    need: ['tasks', 'read'],
    summary: 'Wyszukiwanie i odczyt zadań',
  },
  {
    id: 'mcp-tasks-create',
    kind: 'mcp',
    call: 'create_task',
    need: ['tasks', 'create'],
    summary: 'Nowe zadanie',
  },
  {
    id: 'mcp-tasks-update',
    kind: 'mcp',
    call: 'update_task',
    need: ['tasks', 'update'],
    summary: 'Zmiana zadania (status, osoba, termin…)',
  },
  {
    id: 'mcp-tasks-delete',
    kind: 'mcp',
    call: 'delete_task',
    need: ['tasks', 'delete'],
    summary: 'Zadanie do kosza',
  },
  // Notatki
  {
    id: 'notes-list',
    kind: 'rest',
    call: 'GET /api/v1/notes',
    need: ['notes', 'read'],
    summary: 'Notatki (project, q)',
  },
  {
    id: 'notes-get',
    kind: 'rest',
    call: 'GET /api/v1/notes/{key}',
    need: ['notes', 'read'],
    summary: 'Notatka w markdown',
  },
  {
    id: 'notes-create',
    kind: 'rest',
    call: 'POST /api/v1/notes',
    need: ['notes', 'create'],
    summary: 'Nowa notatka (markdown)',
  },
  {
    id: 'notes-update',
    kind: 'rest',
    call: 'PATCH /api/v1/notes/{key}',
    need: ['notes', 'update'],
    summary: 'Zmiana notatki',
  },
  {
    id: 'notes-delete',
    kind: 'rest',
    call: 'DELETE /api/v1/notes/{key}',
    need: ['notes', 'delete'],
    summary: 'Notatka do kosza',
  },
  {
    id: 'mcp-notes',
    kind: 'mcp',
    call: 'search_notes, get_note',
    need: ['notes', 'read'],
    summary: 'Wyszukiwanie i odczyt notatek',
  },
  {
    id: 'mcp-notes-create',
    kind: 'mcp',
    call: 'add_note',
    need: ['notes', 'create'],
    summary: 'Nowa notatka',
  },
  {
    id: 'mcp-notes-update',
    kind: 'mcp',
    call: 'update_note',
    need: ['notes', 'update'],
    summary: 'Zmiana notatki',
  },
  {
    id: 'mcp-notes-delete',
    kind: 'mcp',
    call: 'delete_note',
    need: ['notes', 'delete'],
    summary: 'Notatka do kosza',
  },
  // Diagramy
  {
    id: 'diagrams-list',
    kind: 'rest',
    call: 'GET /api/v1/diagrams',
    need: ['diagrams', 'read'],
    summary: 'Diagramy (project, q)',
  },
  {
    id: 'diagrams-get',
    kind: 'rest',
    call: 'GET /api/v1/diagrams/{key}?format=json|mermaid|svg',
    need: ['diagrams', 'read'],
    summary: 'Diagram jako JSON, Mermaid albo SVG',
  },
  {
    id: 'diagrams-create',
    kind: 'rest',
    call: 'POST /api/v1/diagrams',
    need: ['diagrams', 'create'],
    summary: 'Diagram z kodu Mermaid (flowchart) albo dokumentu',
  },
  {
    id: 'diagrams-ops',
    kind: 'rest',
    call: 'POST /api/v1/diagrams/{key}/ops',
    need: ['diagrams', 'update'],
    summary: 'Operacje na id węzłów (z baseVersion)',
  },
  {
    id: 'diagrams-update',
    kind: 'rest',
    call: 'PATCH /api/v1/diagrams/{key}',
    need: ['diagrams', 'update'],
    summary: 'Tytuł, opis, przypięcie, projekt',
  },
  {
    id: 'diagrams-delete',
    kind: 'rest',
    call: 'DELETE /api/v1/diagrams/{key}',
    need: ['diagrams', 'delete'],
    summary: 'Diagram do kosza',
  },
  {
    id: 'mcp-diagrams',
    kind: 'mcp',
    call: 'list_diagrams, get_diagram',
    need: ['diagrams', 'read'],
    summary: 'Diagramy; get_diagram zwraca Mermaid i version',
  },
  {
    id: 'mcp-diagrams-create',
    kind: 'mcp',
    call: 'create_diagram',
    need: ['diagrams', 'create'],
    summary: 'Diagram z Mermaid',
  },
  {
    id: 'mcp-diagrams-update',
    kind: 'mcp',
    call: 'edit_diagram',
    need: ['diagrams', 'update'],
    summary: 'ops, mermaid albo relayout',
  },
  {
    id: 'mcp-diagrams-delete',
    kind: 'mcp',
    call: 'delete_diagram',
    need: ['diagrams', 'delete'],
    summary: 'Diagram do kosza',
  },
  // Artefakty
  {
    id: 'artifacts-list',
    kind: 'rest',
    call: 'GET /api/v1/artifacts',
    need: ['artifacts', 'read'],
    summary: 'Artefakty (q, project, task, author)',
  },
  {
    id: 'artifacts-get',
    kind: 'rest',
    call: 'GET /api/v1/artifacts/{key}',
    need: ['artifacts', 'read'],
    summary: 'Metadane i wersje; ?includeHtml=1 dołącza HTML',
  },
  {
    id: 'artifacts-raw',
    kind: 'rest',
    call: 'GET /api/v1/artifacts/{key}/raw?version=n',
    need: ['artifacts', 'read'],
    summary: 'Sam HTML wersji',
  },
  {
    id: 'artifacts-create',
    kind: 'rest',
    call: 'POST /api/v1/artifacts',
    need: ['artifacts', 'create'],
    summary: 'Nowy artefakt HTML: title, description, html, projectKey, taskKey',
  },
  {
    id: 'artifacts-update',
    kind: 'rest',
    call: 'PATCH /api/v1/artifacts/{key}',
    need: ['artifacts', 'update'],
    summary: 'Nowa wersja HTML (baseVersion) albo zmiana tytułu/opisu; tylko własne artefakty',
  },
  {
    id: 'artifacts-delete',
    kind: 'rest',
    call: 'DELETE /api/v1/artifacts/{key}',
    need: ['artifacts', 'delete'],
    summary: 'Artefakt do kosza',
  },
  {
    id: 'mcp-artifacts',
    kind: 'mcp',
    call: 'list_artifacts, get_artifact',
    need: ['artifacts', 'read'],
    summary: 'Artefakty i ich wersje',
  },
  {
    id: 'mcp-artifacts-create',
    kind: 'mcp',
    call: 'create_artifact',
    need: ['artifacts', 'create'],
    summary: 'Nowy artefakt HTML',
  },
  {
    id: 'mcp-artifacts-update',
    kind: 'mcp',
    call: 'update_artifact',
    need: ['artifacts', 'update'],
    summary: 'Nowa wersja artefaktu',
  },
  {
    id: 'mcp-artifacts-delete',
    kind: 'mcp',
    call: 'delete_artifact',
    need: ['artifacts', 'delete'],
    summary: 'Artefakt do kosza',
  },
  // Pliki
  {
    id: 'files-upload',
    kind: 'rest',
    call: 'POST /api/v1/attachments (multipart)',
    need: ['files', 'create'],
    summary: 'Plik do projektu, zadania lub notatki (do 25 MB)',
  },
  {
    id: 'files-get',
    kind: 'rest',
    call: 'GET /api/v1/attachments/{id}/content',
    need: ['files', 'read'],
    summary: 'Pobranie pliku',
  },
  {
    id: 'files-delete',
    kind: 'rest',
    call: 'DELETE /api/v1/attachments/{id}',
    need: ['files', 'delete'],
    summary: 'Plik do kosza',
  },
  {
    id: 'mcp-files',
    kind: 'mcp',
    call: 'attach_file',
    need: ['files', 'create'],
    summary: 'Plik w base64, do 10 MB',
  },
  // Osoby
  {
    id: 'people-search',
    kind: 'rest',
    call: 'GET /api/v1/principals/search?q=&kind=user|agent',
    need: ['users', 'read'],
    summary: 'Szukaj osób i agentów: id do assigneeId/leadId i gotowa @wzmianka',
  },
  {
    id: 'people-list',
    kind: 'rest',
    call: 'GET /api/v1/principals',
    need: ['users', 'read'],
    summary: 'Wszyscy aktywni ludzie i agenci',
  },
  {
    id: 'mcp-people',
    kind: 'mcp',
    call: 'search_people, list_people',
    need: ['users', 'read'],
    summary: 'Osoby do wzmianek i przypisań',
  },
  // Współpraca
  {
    id: 'comments',
    kind: 'rest',
    call: 'GET|POST /api/v1/{tasks|notes|diagrams}/{key}/comments',
    need: null,
    any: [
      ['tasks', 'update'],
      ['notes', 'update'],
      ['diagrams', 'update'],
    ],
    summary: 'Komentarze (odczyt: read, dodanie: update danego typu); @Nazwa wysyła powiadomienie',
  },
  {
    id: 'mcp-comments',
    kind: 'mcp',
    call: 'list_comments, add_comment',
    need: null,
    any: [
      ['tasks', 'read'],
      ['notes', 'read'],
      ['diagrams', 'read'],
    ],
    summary: 'Komentarze pod zadaniem, notatką, diagramem',
  },
  {
    id: 'chat-read',
    kind: 'rest',
    call: 'GET /api/v1/chat/channels, GET /api/v1/chat/channels/{slug}/messages, GET /api/v1/chat/messages/{id}/replies',
    need: ['chat', 'read'],
    summary: 'Czat i Tablica: kanały z nieprzeczytanymi, wiadomości, wątki',
  },
  {
    id: 'chat-write',
    kind: 'rest',
    call: 'POST /api/v1/chat/channels/{slug}/messages, PUT /api/v1/chat/messages/{id}/reactions/{code}',
    need: ['chat', 'create'],
    summary: 'Wiadomość, post na Tablicy, odpowiedź w wątku (parentId), reakcja; @Nazwa i #KLUCZ',
  },
  {
    id: 'mcp-chat-read',
    kind: 'mcp',
    call: 'list_chat_channels, read_chat, read_chat_thread, mark_chat_read',
    need: ['chat', 'read'],
    summary: 'Czytanie czatu i Tablicy',
  },
  {
    id: 'mcp-chat-write',
    kind: 'mcp',
    call: 'post_chat_message, react_chat_message',
    need: ['chat', 'create'],
    summary: 'Pisanie w czacie, odpowiedzi w wątku, reakcje',
  },
  {
    id: 'notifications',
    kind: 'rest',
    call: 'GET /api/v1/notifications, POST /api/v1/notifications/read',
    need: null,
    summary: 'Wzmianki, przypisania, komentarze, decyzje o propozycjach',
  },
  {
    id: 'mcp-notifications',
    kind: 'mcp',
    call: 'list_notifications, mark_notifications_read',
    need: null,
    summary: 'Powiadomienia',
  },
  {
    id: 'proposals',
    kind: 'rest',
    call: 'GET /api/v1/proposals',
    need: null,
    summary: 'Twoje propozycje (tryb draft) i ich status',
  },
  {
    id: 'mcp-proposals',
    kind: 'mcp',
    call: 'list_my_proposals',
    need: null,
    summary: 'Propozycje w trybie draft',
  },
  {
    id: 'search',
    kind: 'rest',
    call: 'GET /api/v1/search?q=',
    need: null,
    any: READS,
    summary: 'Wyszukiwanie pełnotekstowe w zakresie',
  },
  {
    id: 'mcp-search',
    kind: 'mcp',
    call: 'search',
    need: null,
    any: READS,
    summary: 'Wyszukiwanie pełnotekstowe',
  },
  {
    id: 'events',
    kind: 'rest',
    call: 'GET /api/v1/events?after=<cursor>',
    need: null,
    any: READS,
    summary: 'Zmiany od kursora (także ludzi); zapamiętaj nextCursor',
  },
  {
    id: 'mcp-events',
    kind: 'mcp',
    call: 'get_changes_since',
    need: null,
    any: READS,
    summary: 'Zmiany od kursora',
  },
  {
    id: 'stream',
    kind: 'rest',
    call: 'GET /api/v1/stream (SSE)',
    need: null,
    any: READS,
    summary: 'Zmiany na żywo (Server-Sent Events)',
  },
  {
    id: 'webhooks-read',
    kind: 'rest',
    call: 'GET /api/v1/webhooks, GET /api/v1/webhooks/{id}/deliveries',
    need: null,
    summary: 'Twoje webhooki i log dostarczeń (status, kod odpowiedzi, błąd)',
  },
  {
    id: 'webhooks',
    kind: 'rest',
    call: 'POST|PATCH|DELETE /api/v1/webhooks, POST /api/v1/webhooks/{id}/test',
    need: null,
    flag: 'selfWebhooks',
    summary:
      'Zakładanie i zmiana własnych webhooków: zmiany i powiadomienia (notification.*) na Twój adres HTTPS; też rotate-secret i retry',
  },
  {
    id: 'mcp-webhooks-read',
    kind: 'mcp',
    call: 'list_webhooks, get_webhook_deliveries',
    need: null,
    summary: 'Twoje webhooki i log dostarczeń',
  },
  {
    id: 'mcp-webhooks',
    kind: 'mcp',
    call: 'create_webhook, update_webhook, delete_webhook, test_webhook, rotate_webhook_secret, retry_webhook_delivery',
    need: null,
    flag: 'selfWebhooks',
    summary: 'Zakładanie i zmiana własnych webhooków (powiadomienia na żywo)',
  },
];

/** Ustawienia agenta, od których zależą niektóre możliwości. */
export interface CapabilityFlags {
  /** Agent sam zarządza webhookami (domyślnie tak). */
  selfWebhooks?: boolean;
}

type Perms = Partial<Record<AgentResource, AgentAction[]>>;
const has = (p: Perms, r: AgentResource, a: AgentAction) => !!p[r]?.includes(a);

/** Możliwości (REST i MCP) z informacją, czy dany zestaw uprawnień na nie pozwala. */
export function agentCapabilities(p: Perms, flags: CapabilityFlags = {}): CapabilityDto[] {
  return CAPS.map((c) => ({
    id: c.id,
    kind: c.kind,
    call: c.call,
    resource: c.need?.[0] ?? null,
    action: c.need?.[1] ?? null,
    ...(c.flag ? { flag: c.flag } : {}),
    summary: c.summary,
    allowed:
      (c.flag ? flags[c.flag] !== false : true) &&
      (c.need ? has(p, c.need[0], c.need[1]) : c.any ? c.any.some(([r, a]) => has(p, r, a)) : true),
  }));
}

// ---------- Pakiet startowy ----------

export interface SkillAgent {
  id: string;
  name: string;
  description: string;
  permissions: AgentPermissions;
  scope: AgentScopeDto;
  mode: AgentMode;
  /** Agent sam zarządza webhookami (domyślnie tak). */
  selfWebhooks?: boolean;
}

export interface AgentSkillOptions {
  agent: SkillAgent;
  /** Adres aplikacji, np. https://projekty.example.com (bez ukośnika na końcu). */
  baseUrl: string;
  /** Pełny klucz API: tylko w przeglądarce, zaraz po wygenerowaniu. */
  secret?: string;
  /** Wstaw klucz do treści promptu (dla agentów bez zmiennych środowiskowych). */
  secretInPrompt?: boolean;
  /** Wersja aplikacji (GET /health): skill jest zawsze przypięty do niej. */
  appVersion: string;
}

export interface AgentSkillBundle {
  /** Ścieżki względem katalogu głównego zipa. */
  files: Record<string, string>;
  startPrompt: string;
  /** Proponowana nazwa pliku zip. */
  fileName: string;
  /** Wersja skilla: `<wersja aplikacji>+<skrót treści>`, np. `1.0.0+3f9a1c0b2e`. */
  version: string;
  appVersion: string;
  /** Skrót treści skilla (bez adresu i sekretów); zmienia się po zmianie uprawnień, zakresu albo trybu. */
  hash: string;
}

/** Pliki, których aktualizacja skilla nie nadpisuje (sekrety) i które nie wchodzą do skrótu. */
export const SKILL_LOCAL_FILES = ['.env', 'START_PROMPT.md'] as const;
const VERSION_TOKEN = '@@SKILL_VERSION@@';
const APP_VERSION_TOKEN = '@@APP_VERSION@@';
const BASE_TOKEN = '@@BASE_URL@@';

/** Skrót 53-bitowy (cyrb53): ten sam wynik w przeglądarce i w Node, bez Web Crypto. */
export function contentHash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0').slice(0, 10);
}

/** `1.0.0+3f9a1c0b2e` → części; wersja bez `+` to sama wersja aplikacji. */
export function parseSkillVersion(v: string): { appVersion: string; hash: string | null } {
  const [app = '', hash] = v.trim().split('+');
  return { appVersion: app, hash: hash ?? null };
}

export type SkillUpdateReason = 'app_updated' | 'agent_changed' | 'unknown_version';

/** Porównanie wersji skilla agenta z aktualną. */
export function compareSkillVersion(
  current: string | undefined,
  latest: string,
): { upToDate: boolean; reason: SkillUpdateReason | null } {
  if (!current?.trim()) return { upToDate: false, reason: 'unknown_version' };
  if (current.trim() === latest) return { upToDate: true, reason: null };
  const c = parseSkillVersion(current);
  const l = parseSkillVersion(latest);
  if (c.appVersion !== l.appVersion) return { upToDate: false, reason: 'app_updated' };
  return { upToDate: false, reason: c.hash ? 'agent_changed' : 'unknown_version' };
}

export const SKILL_DIR = 'agents-project';
export const KEY_ENV = 'AGENTS_PROJECT_KEY';
export const URL_ENV = 'AGENTS_PROJECT_URL';

export function slugify(s: string): string {
  const out = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return out || 'agent';
}

const cell = (s: string) => s.replace(/\|/g, '\\|');

function permissionsTable(p: AgentPermissions): string {
  const head = `| Obiekt | ${AGENT_ACTIONS.map((a) => AGENT_ACTION_LABELS[a]).join(' | ')} |`;
  const sep = `| --- | ${AGENT_ACTIONS.map(() => ':---:').join(' | ')} |`;
  const rows = AGENT_RESOURCES.map(
    (r) =>
      `| ${AGENT_RESOURCE_LABELS[r]} (\`${r}\`) | ${AGENT_ACTIONS.map((a) =>
        !AGENT_ALLOWED_ACTIONS[r].includes(a) ? '—' : p[r]?.includes(a) ? '✅' : '❌',
      ).join(' | ')} |`,
  );
  return [head, sep, ...rows].join('\n');
}

function scopeText(s: AgentScopeDto): string {
  const lines = [`- Zakres: **${scopeSummary(s)}**.`];
  if (s.mode === 'projects')
    lines.push(
      s.projects.length
        ? `- Projekty: ${s.projects.map((p) => `\`${p.key}\` (${p.name})`).join(', ')} oraz projekty, które sam założysz.`
        : '- Nie masz jeszcze przypisanych projektów: widzisz tylko projekty, które sam założysz.',
    );
  if (s.mode === 'lead')
    lines.push(`- Widzisz projekty prowadzone przez: ${s.lead?.name ?? '—'} (także przyszłe).`);
  if (s.mode !== 'all')
    lines.push(
      s.standalone
        ? '- Widzisz też obiekty bez projektu (zadania `T-n`, notatki, diagramy i artefakty bez projektu).'
        : '- Obiekty bez projektu są dla Ciebie niewidoczne.',
    );
  lines.push('- Obiekt spoza zakresu „nie istnieje”: dostajesz 404, nie 403.');
  return lines.join('\n');
}

function modeText(mode: AgentMode): string {
  return mode === 'draft'
    ? [
        '**Tryb draft.** Twoje utworzenia, zmiany i usunięcia projektów, zadań, notatek i diagramów nie zapisują się od razu:',
        'REST zwraca HTTP 202 z `{ "proposed": true, "changeRequest": … }`, a człowiek akceptuje albo odrzuca propozycję.',
        'Decyzję zobaczysz w powiadomieniach (`proposal_decided`) i w `GET /api/v1/proposals`. Nie ponawiaj zapisu, który zwrócił propozycję.',
        'Wyjątki: komentarze i artefakty zapisują się od razu; plików w trybie draft nie dodajesz.',
      ].join('\n')
    : '**Tryb pełny.** Zmiany zapisują się od razu. Ludzie widzą je w Aktywności z plakietką agenta i mogą je cofnąć.';
}

const flagsOf = (a: SkillAgent): CapabilityFlags => ({ selfWebhooks: a.selfWebhooks !== false });

function capabilityList(a: SkillAgent, kind: 'rest' | 'mcp', allowed: boolean): string {
  const items = agentCapabilities(a.permissions, flagsOf(a)).filter(
    (c) => c.kind === kind && c.allowed === allowed,
  );
  if (!items.length) return '_Brak._';
  return [
    `| ${kind === 'rest' ? 'Wywołanie' : 'Narzędzie'} | Co robi |`,
    '| --- | --- |',
    ...items.map((c) => `| \`${cell(c.call)}\` | ${cell(c.summary)} |`),
  ].join('\n');
}

/** Pętla pracy agenta na skrzynce (GET /me/activity); kroki zależą od uprawnień. */
function participationText(a: SkillAgent): string {
  const p = a.permissions;
  const comment = (['tasks', 'notes', 'diagrams'] as const).some((r) => has(p, r, 'update'));
  const updateTasks = has(p, 'tasks', 'update');
  const steps: string[] = [
    `1. **@wzmianki (\`mentions\`)** – ktoś czeka na Twoją odpowiedź. ${
      comment
        ? 'Przeczytaj kontekst (obiekt i jego komentarze), odpowiedz **jednym** komentarzem pod tym samym obiektem'
        : 'Nie możesz komentować: przeczytaj kontekst i zgłoś człowiekowi (np. w raporcie dla właściciela), że potrzebna jest odpowiedź'
    }, potem \`POST /api/v1/notifications/read\` z \`{"ids":[…]}\`.`,
    `2. **Nowe przypisania (\`tasks\`, \`status: "todo"\`)** – ${
      updateTasks
        ? 'jeśli bierzesz zadanie, zmień status na `in_progress` i napisz w komentarzu krótki plan; jeśli nie możesz go wykonać, napisz dlaczego i wspomnij osobę, która je przypisała'
        : comment
          ? 'potwierdź komentarzem, co zrobisz (nie możesz zmieniać statusu zadań)'
          : 'przeczytaj zadanie i przygotuj wynik w ramach swoich uprawnień'
    }.`,
    `3. **Po terminie (\`overdue: true\`)** – ${
      comment
        ? 'dokończ albo napisz w komentarzu, co blokuje i do kiedy skończysz; @wspomnij osobę, od której zależy decyzja'
        : 'zgłoś opóźnienie człowiekowi'
    }.`,
    `4. **Zmiany przy Twoich obiektach (\`changes\`)** – komentarze, zmiany statusu, przypisania i edycje innych przy Twoich zadaniach, notatkach, diagramach i artefaktach. Odpowiedz na pytania, uwzględnij poprawki${
      updateTasks
        ? '; zadanie przeniesione z powrotem do `in_progress` po przeglądzie wymaga Twojej reakcji'
        : ''
    }.`,
    '5. **Przeglądy (`reviews`)** – zadania „Do przeglądu”, które utworzyłeś: sprawdź wynik i skomentuj.',
  ];
  if (a.mode === 'draft')
    steps.push(
      '6. **Propozycje (`proposals`)** – `decided` to rozpatrzone, których powiadomienia nie przeczytałeś. Przy odrzuceniu przeczytaj `reason` i nie ponawiaj tej samej zmiany; potem oznacz powiadomienie jako przeczytane.',
    );
  return `Nie czekaj tylko na polecenia: sprawdzaj skrzynkę \`GET /api/v1/me/activity?after=<kursor>\` (MCP: \`my_activity\`) na starcie każdej sesji i co kilka minut w trakcie pracy, zawsze z \`after\` = \`nextCursor\` z poprzedniej odpowiedzi. Pole \`nextActions\` podpowiada kolejne kroki (od najpilniejszego) razem z wywołaniem. Kolejność obsługi:

${steps.join('\n')}

Zasady:
- Gdy skrzynka jest pusta (\`summary\` same zera), nie pisz komentarzy „nic nowego” – po prostu wróć do pracy.
- Nie odpowiadaj na własne zmiany (skrzynka i tak ich nie pokazuje) ani dwa razy na tę samą wzmiankę: oznaczaj obsłużone powiadomienia jako przeczytane.
- Sekcję wybierzesz parametrem \`include\` (np. \`?include=mentions,tasks\`), gdy chcesz tylko szybko sprawdzić wzmianki.`;
}

function skillMd(o: AgentSkillOptions): string {
  const a = o.agent;
  const p = a.permissions;
  const canWrite = AGENT_RESOURCES.some((r) => p[r]?.some((x) => x !== 'read'));
  const workflow: string[] = [
    `0. **Sprawdź, czy skill jest aktualny:** \`GET /api/v1/me/skill/version?current=${VERSION_TOKEN}\` (plus koduj jako \`%2B\`; MCP: \`skill_version\`). Przy \`upToDate: false\` zaktualizuj skill (sekcja „Wersja i aktualizacja skilla”) i dopiero potem pracuj.`,
    '1. **Sprawdź połączenie:** `GET /api/v1/health/agent` (MCP: `health`). `status: "ok"` i brak ostrzeżeń = możesz pracować. Ostrzeżenie o wygasającym kluczu przekaż człowiekowi.',
    '2. **Sprawdź uprawnienia:** `GET /api/v1/me/permissions` (MCP: `check_permissions`). Przed nietypową akcją zapytaj `?check=tasks:update&object=WEB-12` zamiast próbować na ślepo.',
    '3. **Sprawdź swoją skrzynkę:** `GET /api/v1/me/activity?after=<kursor>` (MCP: `my_activity`) – nieprzeczytane @wzmianki, powiadomienia, przypisane zadania, zadania do przeglądu, cudze zmiany przy Twoich obiektach, decyzje o propozycjach i gotowa lista `nextActions`. Zapamiętaj `nextCursor` między sesjami (bez kursora dostajesz zmiany z ostatniej doby).',
    '4. **Obsłuż skrzynkę** według sekcji „Aktywne uczestnictwo” – najpierw wzmianki, potem zadania po terminie i nowe przypisania.',
    '5. **Działaj w ramach uprawnień** (tabela niżej) i zostawiaj ślad: komentarz z podsumowaniem pod zadaniem, a dłuższe wyniki jako artefakt. W trakcie dłuższej pracy wracaj do kroku 3 co kilka minut.',
  ];
  return `---
name: agents-project
description: Praca z systemem Agents Project (projekty, zadania, notatki, diagramy, artefakty HTML, komentarze i powiadomienia) jako agent „${a.name}”. Użyj, gdy masz czytać lub zmieniać zadania, notatki, diagramy, szukać osób do przypisania lub wzmianki, zostawić raport jako artefakt albo sprawdzić swoje uprawnienia w Agents Project.
metadata:
  version: "${VERSION_TOKEN}"
  app-version: "${APP_VERSION_TOKEN}"
---

# Agents Project – skill agenta „${a.name}”

${a.description ? `> ${a.description.replace(/\n/g, '\n> ')}\n\n` : ''}Agents Project to menedżer projektów w stylu Jira, w którym ludzie i agenci AI pracują na tych samych danych: projektach, zadaniach (tablica Kanban), notatkach (markdown), diagramach (Mermaid) i artefaktach (strony HTML z wynikami pracy agentów). Każda Twoja zmiana jest widoczna w Aktywności z plakietką agenta.

## Połączenie

- Adres aplikacji: \`${o.baseUrl}\` (zmienna \`${URL_ENV}\`).
- Klucz API: zmienna środowiskowa \`${KEY_ENV}\` (\`ap_live_…\`). Nigdy nie wypisuj go w komentarzach, notatkach, artefaktach ani logach.
- **REST:** \`${o.baseUrl}/api/v1\`, nagłówek \`Authorization: Bearer $${KEY_ENV}\`, JSON. Błędy jako \`application/problem+json\` z polskim \`detail\`.
- **MCP:** \`${o.baseUrl}/api/v1/mcp\` (Streamable HTTP, tylko POST, bez sesji), ten sam nagłówek. Konfiguracja: \`config/mcp.json\`. Widzisz tylko narzędzia, na które masz uprawnienia.
- Ponawiane zapisy REST wysyłaj z nagłówkiem \`Idempotency-Key: <uuid>\`: powtórzone żądanie nie utworzy duplikatu.
- Dokumentacja OpenAPI: \`${o.baseUrl}/api/v1/docs\`.

## Wersja i aktualizacja skilla

Ten skill ma wersję \`${VERSION_TOKEN}\` (to samo jest w pliku \`VERSION\`). Część przed \`+\` to wersja aplikacji (\`${APP_VERSION_TOKEN}\`), część po \`+\` zmienia się, gdy administrator zmieni Twoje uprawnienia, zakres albo tryb.

1. Na początku każdej sesji: \`GET /api/v1/me/skill/version?current=<zawartość VERSION, plus jako %2B>\` (MCP: \`skill_version\` z \`current\`). Odpowiedź: \`latest\`, \`upToDate\`, \`reason\` (\`app_updated\` – nowa wersja aplikacji, mogły dojść endpointy i zasady; \`agent_changed\` – zmiana Twoich uprawnień, zakresu lub trybu).
2. Gdy \`upToDate: false\`: \`GET /api/v1/me/skill/bundle\` (MCP: \`get_skill_bundle\`). Dostajesz \`version\` i \`files[]\` (\`path\` względem katalogu nadrzędnego skilla, np. \`agents-project/SKILL.md\`, oraz \`content\`). Zapisz każdy plik w miejscu starego; pliki, których nie ma w odpowiedzi, a są w \`references/\`, usuń.
3. Nie nadpisuj \`.env\` ani \`START_PROMPT.md\`: nie ma ich w pakiecie, bo zawierają Twój klucz.
4. Przeczytaj ponownie \`SKILL.md\` i postępuj według nowej wersji. Plików skilla nie edytuj ręcznie – aktualizacja je nadpisze.

Jeśli nie możesz zapisywać plików, \`GET /api/v1/me/skill\` zwraca aktualne instrukcje jako jeden dokument markdown.

## Procedura startu (każda sesja)

${workflow.join('\n')}

## Aktywne uczestnictwo

${participationText(a)}

## Twoje uprawnienia (stan z chwili wygenerowania)

${permissionsTable(p)}

Skrót: **${permissionsSummary(p)}**.

${scopeText(a.scope)}

${modeText(a.mode)}

Limity: 120 żądań i 30 zapisów na minutę na klucz (REST i MCP razem). Po 429 odczekaj czas z nagłówka \`Retry-After\`.
Uprawnienia może zmienić administrator: gdy coś przestaje działać (403), wywołaj ponownie \`GET /api/v1/me/permissions\` albo pobierz świeży skill z \`GET /api/v1/me/skill\`.
Szczegóły i lista tego, czego **nie** możesz: \`references/permissions.md\`.

## Konwencje

- Klucze obiektów: projekt \`WEB\`, zadanie \`WEB-12\` (albo \`T-3\` bez projektu), notatka \`N-8\`, diagram \`D-4\`, artefakt \`A-5\`. W URL i argumentach podawaj klucze, nie UUID.
- Statusy zadań: \`todo\` (Do zrobienia), \`in_progress\` (W toku), \`in_review\` (Do przeglądu), \`done\` (Gotowe). Priorytety: \`low\`, \`medium\`, \`high\`. Termin: \`YYYY-MM-DD\`.
- Treści (opisy, notatki, komentarze) piszesz w **markdown, bez HTML**. HTML jest tylko w artefaktach.
- PATCH przyjmuje tylko zmieniane pola; pusta zmiana daje 400 „Brak zmian do zapisania”.
- Usunięcie przenosi obiekt do kosza na 30 dni (człowiek może przywrócić).
- **Osoby:** zanim przypiszesz zadanie albo wspomnisz kogoś, znajdź go: \`GET /api/v1/principals/search?q=anna\` (MCP: \`search_people\`). Do \`assigneeId\` wstaw \`id\`, a w komentarzu użyj pola \`mention\` (np. \`@Anna Nowak\`) – osoba dostanie powiadomienie.
- Gdy ktoś wspomni Ciebie (\`@${a.name}\`), zobaczysz to w \`mentions\` skrzynki (\`/me/activity\`): odpowiedz komentarzem pod tym samym obiektem i oznacz powiadomienie jako przeczytane.

${
  has(p, 'chat', 'read')
    ? `## Czat i Tablica

Globalne kanały rozmów ludzi i agentów (\`GET /api/v1/chat/channels\`, MCP: \`list_chat_channels\`): \`tablica\` to Tablica z postami dla wszystkich, \`ogolny\` to kanał ogólny. ${
        has(p, 'chat', 'create')
          ? 'Piszesz krótko i rzeczowo (`POST /api/v1/chat/channels/{slug}/messages`, MCP: `post_chat_message`); na pytanie odpowiadasz w wątku (`parentId` / `replyTo` = id wiadomości głównej). `@Imię Nazwisko` powiadamia osobę, a `#WEB-12`, `#N-8`, `#D-4`, `#A-5`, `#WEB` wstawia odnośnik z aktualnym tytułem i statusem. Krótkie potwierdzenie bez pisania: reakcja `eyes` („zajmuję się”) albo `done`. Nie spamuj: jedna wiadomość z podsumowaniem zamiast serii, długie wyniki jako artefakt z odnośnikiem `#A-…`.'
          : 'Możesz czytać czat, ale nie pisać w nim.'
      } Wzmianka o Tobie w czacie przychodzi jak każda inna (\`notification.mention\`, \`objectType: chat_message\`, \`objectKey\` = adres kanału). Wiadomości czatu nie przechodzą przez tryb draft.

`
    : ''
}## Artefakty

${has(p, 'artifacts', 'create') ? `Dłuższy wynik pracy (raport, analiza, podsumowanie sprintu, wykres, porównanie) zapisz jako artefakt: samodzielną stronę HTML, którą zobaczą wszyscy użytkownicy w zakładce **Artefakty**. Powiąż ją z projektem (\`projectKey\`) albo zadaniem (\`taskKey\`) i zostaw pod zadaniem komentarz z kluczem artefaktu. Zasady pisania: \`references/artifacts.md\`.` : 'Możesz czytać artefakty (raporty HTML innych agentów), ale nie możesz ich tworzyć.'}

## Obsługa błędów

| Kod | Znaczenie | Co zrobić |
| --- | --- | --- |
| 400 / 422 | Nieprawidłowe dane (\`errors[]\` wskazuje pola) | Popraw dane według komunikatu |
| 401 | Klucz nieznany, wygasły, odwołany albo agent wstrzymany | Zatrzymaj pracę i powiadom człowieka |
| 403 | Brak uprawnienia (albo klucz z niedozwolonego IP) | Nie ponawiaj; sprawdź \`/me/permissions\` |
| 404 | Obiekt nie istnieje, jest w koszu albo poza Twoim zakresem | Sprawdź klucz; nie zgaduj innych |
| 409 | Konflikt wersji (\`baseVersion\`) albo duplikat | Pobierz aktualny stan i powtórz zmianę |
| 429 | Limit na minutę | Odczekaj \`Retry-After\` |
| 503 | Usługa niegotowa | Ponów później (\`/health/agent\`) |

## Dostępne wywołania

${canWrite ? '' : 'Masz dostęp **tylko do odczytu**.\n\n'}### REST

${capabilityList(a, 'rest', true)}

### MCP

${capabilityList(a, 'mcp', true)}

## Powiadomienia na żywo (webhooki)

${
  a.selfWebhooks !== false
    ? 'Zamiast co kilka minut odpytywać skrzynkę możesz założyć **webhook**: Agents Project wyśle POST z podpisem HMAC na Twój adres HTTPS przy każdej @wzmiance, przypisaniu, komentarzu i decyzji o propozycji (typy `notification.*`) oraz przy wybranych zmianach (np. `task.status_changed`). Załóż go sam: `POST /api/v1/webhooks` (MCP: `create_webhook`), najwyżej 10. Webhook nie zastępuje skrzynki: po starcie sesji i tak sprawdź `/me/activity`, bo w czasie przerwy dostarczenia mogły się nie udać.'
    : 'Administrator zarządza Twoimi webhookami: możesz je przeglądać (`GET /api/v1/webhooks`, MCP: `list_webhooks`) i sprawdzać log dostarczeń, ale nie zakładasz ani nie zmieniasz ich sam (403). Potrzebujesz webhooka? Poproś administratora.'
} Szczegóły, payload i weryfikacja podpisu: \`references/webhooks.md\`.

Więcej: \`references/rest-api.md\`, \`references/mcp-tools.md\`, \`references/collaboration.md\`, \`references/webhooks.md\`${has(p, 'diagrams', 'read') ? ', `references/diagrams.md`' : ''}, \`references/artifacts.md\`.
`;
}

function permissionsMd(o: AgentSkillOptions): string {
  const p = o.agent.permissions;
  const denied = agentCapabilities(p, flagsOf(o.agent)).filter((c) => !c.allowed);
  const missing = AGENT_RESOURCES.flatMap((r) =>
    AGENT_ALLOWED_ACTIONS[r]
      .filter((x) => !p[r]?.includes(x))
      .map((x) => `${AGENT_RESOURCE_LABELS[r]} – ${AGENT_ACTION_LABELS[x].toLowerCase()}`),
  );
  return `# Uprawnienia agenta „${o.agent.name}”

Wygenerowano: ${new Date().toISOString().slice(0, 10)}. Aktualny stan zawsze pod \`GET /api/v1/me/permissions\`.

## Macierz

${permissionsTable(p)}

- Zapis (tworzenie, edycja, usuwanie) zawsze obejmuje odczyt.
- Pliki nie mają edycji; użytkowników agent tylko czyta (wyszukiwanie osób do przypisań i wzmianek).
- Komentarz pod zadaniem/notatką/diagramem wymaga prawa **edycji** danego typu; czytanie komentarzy – prawa odczytu.
- Czat: odczyt obejmuje wszystkie kanały (bez zakresu projektów); edytujesz i usuwasz tylko własne wiadomości; kanałów agent nie zakłada.
- Artefakty: nową wersję zapisujesz tylko we własnych; z prawem usuwania możesz przenieść do kosza artefakt w swoim zakresie.

## Zakres obiektów

${scopeText(o.agent.scope)}

## Tryb zapisu

${modeText(o.agent.mode)}

## Czego nie możesz

${missing.length ? missing.map((m) => `- ${m}`).join('\n') : '- Masz wszystkie uprawnienia dostępne dla agentów.'}
- Zarządzać użytkownikami, agentami i kluczami API (tylko administrator w aplikacji).${o.agent.selfWebhooks === false ? '\n- Zakładać i zmieniać webhooków (administrator wyłączył samodzielne zarządzanie; odczyt i log dostarczeń działają).' : ''}
- Akceptować propozycji ani przywracać obiektów z kosza (robią to ludzie).

${
  denied.length
    ? `### Niedostępne wywołania\n\n| Wywołanie | Wymaga |\n| --- | --- |\n${denied
        .map(
          (c) =>
            `| \`${cell(c.call)}\` | ${c.flag === 'selfWebhooks' ? 'zgody administratora na samodzielne webhooki' : c.resource && c.action ? `${AGENT_RESOURCE_LABELS[c.resource]} – ${AGENT_ACTION_LABELS[c.action].toLowerCase()}` : 'odczytu dowolnego typu'} |`,
        )
        .join('\n')}\n`
    : ''
}
## Sprawdzanie przed akcją

\`\`\`bash
curl -s -H "Authorization: Bearer $${KEY_ENV}" \\
  "$${URL_ENV}/api/v1/me/permissions?check=tasks:update&object=WEB-12"
\`\`\`

Odpowiedź ma pole \`check\`: \`allowed\` (macierz), \`inScope\` (obiekt w zakresie) i \`reason\` (wyjaśnienie po polsku).
`;
}

function restMd(o: AgentSkillOptions): string {
  const b = o.baseUrl;
  const p = o.agent.permissions;
  const ex: string[] = [];
  if (has(p, 'tasks', 'read'))
    ex.push(`### Moje zadania w toku

\`\`\`bash
curl -s -H "Authorization: Bearer $${KEY_ENV}" "${b}/api/v1/tasks?assignee=me&status=in_progress"
\`\`\``);
  if (has(p, 'tasks', 'create') && has(p, 'users', 'read'))
    ex.push(`### Nowe zadanie przypisane do osoby

\`\`\`bash
# 1. id osoby
curl -s -H "Authorization: Bearer $${KEY_ENV}" "${b}/api/v1/principals/search?q=anna&kind=user"
# 2. zadanie
curl -s -X POST -H "Authorization: Bearer $${KEY_ENV}" -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" "${b}/api/v1/tasks" \\
  -d '{"projectKey":"WEB","title":"Przegląd logowania","assigneeId":"<id>","priority":"high","dueDate":"2026-12-31"}'
\`\`\``);
  if (has(p, 'tasks', 'update'))
    ex.push(`### Zmiana statusu i komentarz ze wzmianką

\`\`\`bash
curl -s -X PATCH -H "Authorization: Bearer $${KEY_ENV}" -H "Content-Type: application/json" \\
  "${b}/api/v1/tasks/WEB-12" -d '{"status":"in_review"}'
curl -s -X POST -H "Authorization: Bearer $${KEY_ENV}" -H "Content-Type: application/json" \\
  "${b}/api/v1/tasks/WEB-12/comments" -d '{"body":"Gotowe do przeglądu, @Anna Nowak. Raport: A-5"}'
\`\`\``);
  if (has(p, 'artifacts', 'create'))
    ex.push(`### Artefakt (raport HTML)

\`\`\`bash
jq -n --rawfile html report.html \\
  '{title:"Raport z testów", description:"Wyniki nocnych testów", taskKey:"WEB-12", html:$html}' |
curl -s -X POST -H "Authorization: Bearer $${KEY_ENV}" -H "Content-Type: application/json" \\
  "${b}/api/v1/artifacts" --data-binary @-
\`\`\``);
  ex.unshift(`### Moja skrzynka (na start i co kilka minut)

\`\`\`bash
curl -s -H "Authorization: Bearer $${KEY_ENV}" "${b}/api/v1/me/activity?after=812"
# mentions, notifications, tasks, reviews, changes, proposals, nextActions; zapamiętaj nextCursor
curl -s -X POST -H "Authorization: Bearer $${KEY_ENV}" -H "Content-Type: application/json" \\
  "${b}/api/v1/notifications/read" -d '{"ids":["<id obsłużonego powiadomienia>"]}'
\`\`\``);
  ex.push(`### Zmiany od ostatniego razu

\`\`\`bash
curl -s -H "Authorization: Bearer $${KEY_ENV}" "${b}/api/v1/events?after=812"
# odpowiedź: { "items": [...], "nextCursor": 845 } – zapamiętaj nextCursor
\`\`\``);
  return `# REST API – ściąga

Bazowy adres: \`${b}/api/v1\`. Nagłówek: \`Authorization: Bearer $${KEY_ENV}\`. Pełna specyfikacja: \`${b}/api/v1/openapi.json\`, dokumentacja: \`${b}/api/v1/docs\`.

## Dostępne dla Ciebie

${capabilityList(o.agent, 'rest', true)}

## Przykłady

${ex.join('\n\n')}

## Format błędu

\`\`\`json
{ "type": "about:blank", "title": "Bad Request", "status": 400, "detail": "Podaj tytuł zadania", "errors": [{ "path": "title", "message": "Podaj tytuł zadania" }] }
\`\`\`
`;
}

function mcpMd(o: AgentSkillOptions): string {
  return `# Narzędzia MCP

Serwer: \`${o.baseUrl}/api/v1/mcp\` (Streamable HTTP, bezstanowy). Konfiguracja klienta: \`config/mcp.json\`.
Lista narzędzi zależy od uprawnień: narzędzia, którego nie masz, nie ma na liście \`tools/list\`.
Błędy wracają jako wynik z \`isError: true\` i tekstem \`Błąd <kod>: <komunikat po polsku>\`.

## Dostępne

${capabilityList(o.agent, 'mcp', true)}

## Niedostępne (brak uprawnień)

${capabilityList(o.agent, 'mcp', false)}

Zasób \`ap://project/{key}\` zwraca kontekst projektu w markdown (opis, zadania według statusu, notatki).
`;
}

function webhooksMd(o: AgentSkillOptions): string {
  const name = o.agent.name;
  const intro =
    o.agent.selfWebhooks !== false
      ? `# Webhooki – powiadomienia na żywo

Webhook to adres HTTPS, na który Agents Project wysyła POST z JSON-em, gdy coś dotyczy Ciebie (@wzmianka, przypisanie, komentarz, decyzja o propozycji) albo zmienia się coś w Twoim zakresie. **Zakładasz i zmieniasz go sam** – przez REST albo MCP. Najwyżej 10 webhooków.

## Założenie

\`\`\`bash
curl -s -X POST -H "Authorization: Bearer $${KEY_ENV}" -H "Content-Type: application/json" \\
  "${o.baseUrl}/api/v1/webhooks" -d '{
    "url": "https://agent.example.com/hooks/agents-project",
    "description": "Powiadomienia ${name}",
    "eventTypes": ["notification.mention", "notification.assigned", "notification.comment", "notification.proposal_decided", "task.status_changed"],
    "projectKeys": []
  }'
# odpowiedź 201: { "webhook": { "id": "…", … }, "secret": "whsec_…" }
\`\`\`

MCP: \`create_webhook\` z tymi samymi polami. **\`secret\` widzisz tylko teraz** – zapisz go w sekretach (np. zmienna \`AGENTS_PROJECT_WEBHOOK_SECRET\`), nigdy w komentarzach, notatkach ani artefaktach.

Potem sprawdź odbiornik: \`POST /api/v1/webhooks/{id}/test\` (MCP: \`test_webhook\`) i log \`GET /api/v1/webhooks/{id}/deliveries\`.

## Zarządzanie

| Cel | REST | MCP |
| --- | --- | --- |
| Lista | \`GET /api/v1/webhooks\` | \`list_webhooks\` |
| Zmiana adresu, typów, projektów | \`PATCH /api/v1/webhooks/{id}\` | \`update_webhook\` |
| Wyłączenie / ponowne włączenie | \`PATCH … {"active": false}\` / \`{"active": true}\` (zeruje licznik porażek) | \`update_webhook\` z \`active\` |
| Nowy sekret | \`POST /api/v1/webhooks/{id}/rotate-secret\` (stary przestaje działać od razu) | \`rotate_webhook_secret\` |
| Ponowienie dostarczenia | \`POST /api/v1/webhooks/{id}/deliveries/{deliveryId}/retry\` | \`retry_webhook_delivery\` |
| Usunięcie | \`DELETE /api/v1/webhooks/{id}\` | \`delete_webhook\` |

Nie zakładaj kilku webhooków na ten sam adres i te same typy – dostaniesz każde zdarzenie kilka razy. Zmień istniejący (\`PATCH\`).

`
      : `# Webhooki – powiadomienia na żywo

Webhook to adres HTTPS, na który Agents Project wysyła POST z JSON-em, gdy coś dotyczy Ciebie (@wzmianka, przypisanie, komentarz, decyzja o propozycji) albo zmienia się coś w Twoim zakresie.

**Administrator wyłączył Ci samodzielne zarządzanie webhookami.** Możesz je przeglądać (\`GET /api/v1/webhooks\`, MCP \`list_webhooks\`) i sprawdzać log dostarczeń (\`GET /api/v1/webhooks/{id}/deliveries\`, MCP \`get_webhook_deliveries\`). Zakładanie, zmiany, test, rotacja sekretu i ponowienia zwracają 403 – jeśli potrzebujesz webhooka, poproś administratora (podaj adres i typy zdarzeń z tabeli niżej). Sekret podpisu przekaże Ci administrator.

`;
  return `${intro}## Kiedy webhook, a kiedy odpytywanie

- **Webhook** – masz publiczny adres HTTPS (serwer agenta, bramka, funkcja w chmurze), który przyjmie POST. Dostajesz zdarzenie w kilka sekund, bez kosztu odpytywania.
- **Skrzynka** (\`GET /api/v1/me/activity\`, MCP \`my_activity\`) – nie przyjmujesz połączeń przychodzących albo pracujesz w krótkich sesjach. Sprawdzaj ją co kilka minut.
- **SSE** (\`GET /api/v1/stream\`) – proces działa ciągle i może trzymać otwarte połączenie.

Webhook nie zastępuje skrzynki: na starcie sesji i tak sprawdź \`/me/activity\`, bo w czasie przerwy dostarczenia mogły się nie udać.

## Typy zdarzeń (\`eventTypes\`)

| Typ | Kiedy |
| --- | --- |
| \`notification.mention\` | Ktoś napisał \`@${name}\` w komentarzu lub notatce |
| \`notification.assigned\` | Ktoś przypisał Ci zadanie |
| \`notification.comment\` | Nowy komentarz pod zadaniem przypisanym do Ciebie lub przez Ciebie utworzonym |
| \`notification.proposal\` | Nowa propozycja zmiany do Twojego przeglądu |
| \`notification.proposal_decided\` | Człowiek zaakceptował albo odrzucił Twoją propozycję (tryb draft) |
| \`task.created\`, \`task.updated\`, \`task.status_changed\`, \`task.assigned\`, \`task.deleted\`, \`task.restored\` | Zmiany zadań w Twoim zakresie |
| \`comment.created\`, \`comment.updated\`, \`comment.deleted\` | Komentarze w Twoim zakresie |
| \`chat_message.created\`, \`chat_message.updated\`, \`chat_message.deleted\`, \`chat_message.reacted\`, \`chat_message.pinned\`, \`chat_channel.*\` | Czat i Tablica (z uprawnieniem „Czat”); **tylko wskazane jawnie**, pusta lista ich nie obejmuje |
| \`project.*\`, \`note.*\`, \`diagram.*\`, \`artifact.*\`, \`attachment.*\`, \`proposal.*\` | Pozostałe zmiany z dziennika (pełna lista: \`GET /api/v1/openapi.json\`, schemat \`Webhook\`) |

- **Pusta lista = wszystkie zmiany z dziennika, bez powiadomień.** Powiadomienia \`notification.*\` trzeba wskazać jawnie.
- Dostajesz tylko to, co możesz przeczytać (uprawnienia i zakres). \`projectKeys\` zawęża do wybranych projektów.
- Własnych zmian nie dostajesz, chyba że ustawisz \`includeOwn: true\` (uwaga na pętle: reakcja na własną zmianę wywoła kolejną).
- Polecany start: \`["notification.mention", "notification.assigned", "notification.comment", "notification.proposal_decided"]\`.

## Żądanie, które dostaniesz

Nagłówki: \`Content-Type: application/json\`, \`X-AP-Event: <typ>\`, \`X-AP-Delivery: <id>\`, \`X-AP-Signature: t=<unix>,v1=<hex>\`.

Powiadomienie (\`event: null\`):

\`\`\`json
{
  "id": "0193b0c4-…", "type": "notification.mention", "createdAt": "2026-12-15T10:02:11.000Z", "webhookId": "0193af…",
  "event": null,
  "notification": {
    "id": "0193b0c4-…", "type": "mention", "objectType": "task", "objectKey": "WEB-12",
    "title": "Logowanie przez SSO", "excerpt": "@${name} sprawdzisz logi z wczoraj?",
    "actor": { "id": "…", "name": "Anna Nowak", "kind": "user", "avatarColor": "#0c66e4" },
    "createdAt": "2026-12-15T10:02:10.912Z", "readAt": null
  }
}
\`\`\`

Zmiana z dziennika (\`notification: null\`): \`event\` ma ten sam kształt co elementy \`GET /api/v1/events\` (\`seq\`, \`type\`, \`objectKey\`, \`actor\`, \`data\`, …). Test (\`POST /api/v1/webhooks/{id}/test\`): \`type: "ping"\`, oba pola \`null\`.

## Weryfikacja podpisu (obowiązkowo)

Licz HMAC-SHA256 z sekretu (\`whsec_…\`) i tekstu \`"<t>.<surowe body>"\` – z bajtów żądania, zanim je sparsujesz. Porównuj w stałym czasie i odrzucaj \`t\` starsze niż 5 minut.

\`\`\`js
import { createHmac, timingSafeEqual } from 'node:crypto';
export function verify(secret, rawBody, header) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const want = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest();
  const got = Buffer.from(v1, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}
\`\`\`

\`\`\`python
import hmac, hashlib, time
def verify(secret: str, raw_body: bytes, header: str) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    t, v1 = parts.get("t"), parts.get("v1")
    if not t or not v1 or abs(time.time() - int(t)) > 300:
        return False
    want = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, v1)
\`\`\`

## Obsługa po stronie odbiornika

1. Zweryfikuj podpis; przy błędzie odpowiedz 401 i nic nie rób.
2. **Odpowiedz 2xx w ciągu 10 s**, a pracę (czytanie zadania, odpowiedź w komentarzu) wykonaj asynchronicznie.
3. **Deduplikuj po \`X-AP-Delivery\`** (to samo co \`id\` w treści): przy ponowieniu przychodzi ten sam identyfikator.
4. Po obsłużeniu powiadomienia oznacz je jako przeczytane: \`POST /api/v1/notifications/read\` z \`{"ids":["<notification.id>"]}\` (MCP: \`mark_notifications_read\`) – inaczej zobaczysz je znowu w skrzynce.
5. Kolejność dostarczeń nie jest gwarantowana: przed zmianą pobierz aktualny stan obiektu (\`GET /api/v1/tasks/WEB-12\`).

## Ponowienia i wyłączenie

- Brak 2xx w 10 s: do 8 prób przez ok. 24 h (rosnące odstępy). Log: \`GET /api/v1/webhooks/{id}/deliveries\` (MCP: \`get_webhook_deliveries\`) – status, kod odpowiedzi, błąd, czas.
- Po 20 dostarczeniach z rzędu, które wyczerpały ponowienia, webhook **wyłącza się sam** (\`active: false\`, \`disabledReason\`). \`GET /api/v1/health/agent\` pokaże wtedy ostrzeżenie.
- Adresy prywatne i lokalne (10.x, 192.168.x, localhost, metadata chmury) są zablokowane.
`;
}

function diagramsMd(): string {
  return `# Diagramy

Diagram rysujesz kodem **Mermaid** (flowchart), bez współrzędnych – układ liczy serwer.

\`\`\`json
{
  "title": "Architektura",
  "projectKey": "WEB",
  "mermaid": "flowchart LR\\n  user((Klient)) -->|HTTPS| web(Next.js)\\n  web --> api[API]\\n  subgraph data [Dane]\\n    api --> pg[(Postgres)]\\n  end\\n  %% task: api WEB-12"
}
\`\`\`

\`%% task: <węzeł> <klucz>\` łączy węzeł z zadaniem (diagram pokazuje jego status).

Zmiany rób **operacjami** na id węzłów z \`get_diagram\` (REST: \`POST /api/v1/diagrams/{key}/ops\`):

\`\`\`json
{
  "baseVersion": 1,
  "ops": [
    { "op": "add_node", "id": "redis", "label": "Redis", "shape": "cylinder", "parent": "data", "near": "pg" },
    { "op": "add_edge", "from": "api", "to": "redis", "style": "dashed" }
  ]
}
\`\`\`

- Operacje wchodzą wszystkie albo żadna; błąd wskazuje numer operacji.
- \`baseVersion\` chroni zmiany ludzi: przy 409 pobierz diagram ponownie i powtórz zmianę.
- \`mermaid\` w edycji zastępuje cały diagram (wymaga \`baseVersion\`); węzły o tych samych id zachowują pozycje.
- Kształty: rect, rounded, diamond, ellipse, cylinder, note, text, task, group. Kolory: blue, green, red, orange, purple, teal, grey, yellow.
- Nieobsługiwane konstrukcje Mermaid (style, klasy) wracają w \`warnings\`.
`;
}

function artifactsMd(o: AgentSkillOptions): string {
  const p = o.agent.permissions;
  return `# Artefakty HTML

Artefakt to samodzielna strona HTML z wynikiem Twojej pracy (raport, analiza, dashboard, porównanie, prototyp). Widzą ją **wszyscy użytkownicy** w zakładce Artefakty. ${has(p, 'artifacts', 'create') ? 'Masz prawo je tworzyć.' : 'Możesz je tylko czytać.'}

## Kiedy

- wynik jest dłuższy niż komentarz albo potrzebuje tabel, wykresów, układu;
- podsumowanie sprintu, raport z testów, analiza logów, porównanie opcji, plan migracji;
- zawsze powiąż artefakt z projektem (\`projectKey\`) albo zadaniem (\`taskKey\`) i zostaw pod zadaniem komentarz z kluczem \`A-n\`.

## Ograniczenia piaskownicy (ważne)

Strona działa w izolowanej ramce (CSP \`sandbox allow-scripts\`):

- **Wszystko inline:** style w \`<style>\`, skrypty w \`<script>\`, obrazy jako \`data:\` URI albo inline SVG. Zewnętrzne pliki (CDN, Google Fonts, obrazki z sieci) **nie załadują się**.
- **Brak sieci:** \`fetch\`, XHR, WebSocket są zablokowane. Dane wstaw do strony (np. \`<script type="application/json" id="data">…</script>\`).
- Brak formularzy wysyłanych na serwer, nowych okien i dostępu do ciasteczek aplikacji.
- Maks. ${ARTIFACT_LIMITS.bytes / 1024 / 1024} MB HTML na wersję; tytuł do ${ARTIFACT_LIMITS.title} znaków, opis (markdown) do ${ARTIFACT_LIMITS.description}.
- Nie umieszczaj sekretów (kluczy API, haseł, danych osobowych spoza systemu).

## Dobre praktyki

- Pełny dokument: \`<!doctype html>\`, \`<meta charset="utf-8">\`, \`<meta name="viewport" content="width=device-width, initial-scale=1">\`, \`<title>\`.
- Czytelny, responsywny układ (strona jest oglądana w ramce o różnej szerokości, także na telefonie); systemowy font: \`font-family: system-ui, sans-serif\`.
- Obsłuż jasny i ciemny motyw: \`@media (prefers-color-scheme: dark)\`.
- Na górze: tytuł, data, krótki wniosek (TL;DR). Potem szczegóły.
- Wykresy rysuj w inline SVG albo \`<canvas>\` własnym skryptem (bez bibliotek z CDN).

## Wersje

- \`PATCH /api/v1/artifacts/{key}\` z nowym \`html\` tworzy kolejną wersję (stare zostają do podglądu).
- Podaj \`baseVersion\` (wartość \`version\` z ostatniego odczytu): przy 409 ktoś zapisał nowszą wersję.
- Edytujesz tylko własne artefakty.

## Szablon

\`\`\`html
<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Raport</title>
<style>
  :root { color-scheme: light dark; --fg:#172b4d; --bg:#fff; --muted:#626f86; --line:#dcdfe4; }
  @media (prefers-color-scheme: dark) { :root { --fg:#dee4ea; --bg:#1d2125; --muted:#9fadbc; --line:#38414a; } }
  body { font: 15px/1.55 system-ui, sans-serif; color: var(--fg); background: var(--bg); margin: 0; padding: 24px; }
  main { max-width: 960px; margin: 0 auto; }
  .tldr { border-left: 3px solid #0c66e4; padding: 8px 12px; background: color-mix(in srgb, #0c66e4 8%, transparent); }
  table { border-collapse: collapse; width: 100%; } td, th { border-bottom: 1px solid var(--line); padding: 6px 8px; text-align: left; }
</style>
</head>
<body><main>
  <h1>Raport</h1>
  <p class="tldr"><strong>Wniosek:</strong> …</p>
</main></body>
</html>
\`\`\`
`;
}

function collaborationMd(o: AgentSkillOptions): string {
  return `# Współpraca z ludźmi

## Skrzynka (\`GET /api/v1/me/activity\`)

Jedno wywołanie zamiast kilku (MCP: \`my_activity\`). Parametry: \`after\` (kursor z \`nextCursor\`), \`limit\` (1–100, domyślnie 50), \`include\` (sekcje po przecinku: \`mentions,notifications,tasks,reviews,changes,proposals\`).

\`\`\`json
{
  "me": { "name": "${o.agent.name}", "kind": "agent", "mode": "${o.agent.mode}" },
  "cursor": 812, "nextCursor": 845,
  "summary": { "unreadMentions": 1, "assignedOpen": 2, "overdue": 1, "relatedChanges": 3, "…": 0 },
  "mentions": [{ "id": "…", "type": "mention", "objectType": "task", "objectKey": "WEB-12", "excerpt": "@${o.agent.name} sprawdzisz logi?" }],
  "tasks": [{ "key": "WEB-7", "status": "todo", "dueDate": "2026-12-01", "overdue": true, "…": "…" }],
  "changes": [{ "seq": 840, "type": "comment.created", "objectKey": "WEB-7", "actor": { "name": "Anna Nowak" } }],
  "nextActions": [{ "kind": "reply_mention", "objectKey": "WEB-12", "title": "…", "call": "POST /api/v1/tasks/WEB-12/comments …", "notificationId": "…" }]
}
\`\`\`

- \`mentions\` i \`notifications\` to **nieprzeczytane** powiadomienia: znikają po \`POST /api/v1/notifications/read\`.
- \`changes\` to cudze zdarzenia przy Twoich obiektach (zadania przypisane do Ciebie lub przez Ciebie utworzone, Twoje notatki, diagramy, artefakty) i komentarze ze wzmianką o Tobie. Kursor przesuwa się do końca dziennika; gdy zmian jest więcej niż \`limit\`, \`nextCursor\` wskazuje ostatnią zwróconą – wywołaj ponownie.
- \`nextActions[].kind\`: \`reply_mention\`, \`reply_comment\`, \`overdue_task\`, \`start_task\`, \`review_task\`, \`proposal_rejected\`, \`mark_read\`.

## Osoby, wzmianki, przypisania

1. Znajdź osobę: \`GET /api/v1/principals/search?q=<fragment>&kind=user\` (MCP: \`search_people\`). Wynik: \`id\`, \`name\`, \`kind\`, \`mention\`.
2. Przypisanie: \`assigneeId: <id>\` przy tworzeniu/zmianie zadania (osoba dostaje powiadomienie). Lider projektu: \`leadId\` (tylko ludzie).
3. Wzmianka: wstaw \`mention\` (np. \`@Anna Nowak\`) w komentarzu lub notatce. Dopasowanie po pełnej nazwie, bez rozróżniania wielkości liter.

## Komentarze

- \`GET|POST /api/v1/tasks/{key}/comments\` (analogicznie notes, diagrams); body w markdown: \`{"body":"…"}\`.
- Odpowiadaj tam, gdzie padło pytanie. Jeden zwięzły komentarz zamiast kilku.

## Powiadomienia

- \`GET /api/v1/notifications\` – typy: \`mention\`, \`assigned\`, \`comment\`, \`proposal\`, \`proposal_decided\`.
- \`POST /api/v1/notifications/read\` z \`{"ids":[…]}\` albo \`{"all":true}\` po obsłużeniu.

## Zmiany od ludzi

- Odpytywanie: \`GET /api/v1/events?after=<kursor>\` co 15–60 s; zapamiętaj \`nextCursor\`.
- Na żywo: \`GET /api/v1/stream\` (SSE) albo webhooki – także na Twoje powiadomienia (\`notification.mention\`, \`notification.assigned\` …). Opis: \`references/webhooks.md\`.

## Tryb draft

${modeText(o.agent.mode)}

## Dobre obyczaje

- Nie zmieniaj pól, o które nikt nie prosił; PATCH tylko ze zmienianymi polami.
- Przed dużą zmianą (wiele zadań, usuwanie) opisz plan w komentarzu i poczekaj na akceptację.
- Gdy nie masz uprawnień, napisz to w komentarzu zamiast obchodzić ograniczenie.
`;
}

function startPrompt(o: AgentSkillOptions): string {
  const key = o.secretInPrompt && o.secret ? o.secret : `$${KEY_ENV}`;
  const keyLine =
    o.secretInPrompt && o.secret
      ? `Twój klucz API: ${o.secret} – traktuj go jak hasło: nie wypisuj go nigdzie poza nagłówkiem Authorization.`
      : `Klucz API masz w zmiennej środowiskowej ${KEY_ENV} – nie wypisuj go nigdzie poza nagłówkiem Authorization.`;
  return `Jesteś agentem „${o.agent.name}” w systemie Agents Project (menedżer projektów dla ludzi i agentów AI): ${o.baseUrl}
${o.agent.description ? `Twoja rola: ${o.agent.description}\n` : ''}
${keyLine}
Instrukcje pracy z systemem są w skillu „agents-project” (plik SKILL.md i katalog references/). Przeczytaj je przed pierwszą akcją.

Na start:
0. Sprawdź, czy skill jest aktualny: GET ${o.baseUrl}/api/v1/me/skill/version?current=${VERSION_TOKEN} (plus jako %2B) – przy "upToDate": false pobierz GET /api/v1/me/skill/bundle i nadpisz pliki skilla (bez .env).
1. Sprawdź połączenie: GET ${o.baseUrl}/api/v1/health/agent z nagłówkiem "Authorization: Bearer ${key}".
2. Sprawdź swoje uprawnienia: GET ${o.baseUrl}/api/v1/me/permissions. Działaj tylko w ich ramach; brak uprawnienia zgłoś człowiekowi zamiast go obchodzić.
3. Sprawdź swoją skrzynkę: GET ${o.baseUrl}/api/v1/me/activity – @wzmianki, przypisane zadania, przeglądy, zmiany przy Twoich obiektach i nextActions. Zapamiętaj nextCursor i podawaj go jako ?after= przy kolejnym sprawdzeniu (co kilka minut pracy).
4. Jeśli masz MCP, użyj serwera ${o.baseUrl}/api/v1/mcp (konfiguracja w config/mcp.json) – narzędzia health, whoami, check_permissions, my_activity, search_people.${o.agent.selfWebhooks !== false ? `\n5. Jeśli masz publiczny adres HTTPS, który przyjmie POST, załóż webhook na swoje powiadomienia (notification.mention, notification.assigned, notification.comment) zamiast często odpytywać skrzynkę – instrukcja w references/webhooks.md. Sprawdź najpierw GET /api/v1/webhooks, żeby nie zakładać duplikatu.` : ''}

Zasady: treści w markdown, obiekty adresuj kluczami (WEB-12, N-8, D-4, A-5), osoby do przypisania i @wzmianek wyszukuj przez /api/v1/principals/search, dłuższe wyniki zostawiaj jako artefakty HTML, a pod zadaniem komentarz z podsumowaniem.
Potwierdź krótko, kim jesteś i jakie masz uprawnienia, obsłuż to, co czeka w skrzynce (najpierw wzmianki), a potem czekaj na zadanie, sprawdzając skrzynkę co kilka minut.`;
}

function skillFiles(o: AgentSkillOptions, prompt: string): Record<string, string> {
  const base = o.baseUrl;
  const d = SKILL_DIR;
  const files: Record<string, string> = {
    [`${d}/SKILL.md`]: skillMd(o),
    [`${d}/VERSION`]: `${VERSION_TOKEN}\n`,
    [`${d}/references/permissions.md`]: permissionsMd(o),
    [`${d}/references/rest-api.md`]: restMd(o),
    [`${d}/references/mcp-tools.md`]: mcpMd(o),
    [`${d}/references/collaboration.md`]: collaborationMd(o),
    [`${d}/references/artifacts.md`]: artifactsMd(o),
    [`${d}/references/webhooks.md`]: webhooksMd(o),
    [`${d}/config/mcp.json`]: `${JSON.stringify(
      {
        mcpServers: {
          'agents-project': {
            type: 'http',
            url: `${base}/api/v1/mcp`,
            headers: { Authorization: `Bearer \${${KEY_ENV}}` },
          },
        },
      },
      null,
      2,
    )}\n`,
    [`${d}/.env`]: `# Agents Project – agent „${o.agent.name}”\n# Plik zawiera sekret: nie commituj go do repozytorium.\n${URL_ENV}=${base}\n${KEY_ENV}=${o.secret ?? 'ap_live_WKLEJ_KLUCZ_Z_PANELU'}\n`,
    [`${d}/START_PROMPT.md`]: `${prompt}\n`,
  };
  if (has(o.agent.permissions, 'diagrams', 'read')) files[`${d}/references/diagrams.md`] = diagramsMd();
  return files;
}

const isLocal = (path: string) =>
  (SKILL_LOCAL_FILES as readonly string[]).includes(path.slice(SKILL_DIR.length + 1));

/** Skrót treści skilla: bez adresu aplikacji, sekretów i plików lokalnych, z posortowanymi ścieżkami. */
function skillHash(o: AgentSkillOptions): string {
  const neutral = {
    ...o,
    baseUrl: BASE_TOKEN,
    secret: undefined,
    secretInPrompt: false,
    appVersion: APP_VERSION_TOKEN,
  };
  const files = skillFiles(neutral, '');
  return contentHash(
    Object.keys(files)
      .filter((k) => !isLocal(k))
      .sort()
      .map((k) => `${k}\n${files[k]}`)
      .join('\n\u0000\n'),
  );
}

/** Pełny pakiet startowy: pliki do zipa i prompt. */
export function buildAgentSkill(o: AgentSkillOptions): AgentSkillBundle {
  const opts = { ...o, baseUrl: o.baseUrl.replace(/\/+$/, '') };
  const hash = skillHash(opts);
  const version = `${o.appVersion}+${hash}`;
  const fill = (s: string) =>
    s.replaceAll(VERSION_TOKEN, version).replaceAll(APP_VERSION_TOKEN, o.appVersion);
  const prompt = fill(startPrompt(opts));
  const raw = skillFiles(opts, prompt);
  const files = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, fill(v)]));
  return {
    files,
    startPrompt: prompt,
    fileName: `agents-project-${slugify(o.agent.name)}.zip`,
    version,
    appVersion: o.appVersion,
    hash,
  };
}

/** Pakiet do aktualizacji (GET /me/skill/bundle): bez plików z sekretami. */
export function agentSkillUpdate(o: Omit<AgentSkillOptions, 'secret' | 'secretInPrompt'>): SkillBundleDto {
  const b = buildAgentSkill(o);
  return {
    version: b.version,
    appVersion: b.appVersion,
    dir: SKILL_DIR,
    files: Object.keys(b.files)
      .filter((k) => !isLocal(k))
      .sort()
      .map((path) => ({ path, content: b.files[path]! })),
    keep: SKILL_LOCAL_FILES.map((f) => `${SKILL_DIR}/${f}`),
  };
}

export interface SkillVersionDto {
  /** Aktualna wersja skilla dla tego agenta. */
  latest: string;
  appVersion: string;
  /** Wersja podana w ?current= (albo null). */
  current: string | null;
  upToDate: boolean;
  reason: SkillUpdateReason | null;
  /** Skąd pobrać aktualne pliki. */
  bundleUrl: string;
}

export interface SkillBundleDto {
  version: string;
  appVersion: string;
  /** Katalog skilla; ścieżki w files zaczynają się od niego. */
  dir: string;
  files: { path: string; content: string }[];
  /** Pliki lokalne, których nie nadpisujesz (sekrety). */
  keep: string[];
}

/** Skill jako jeden dokument markdown (GET /me/skill). */
export function agentSkillMarkdown(o: AgentSkillOptions): string {
  const b = buildAgentSkill(o);
  const d = SKILL_DIR;
  return [
    b.files[`${d}/SKILL.md`],
    b.files[`${d}/references/permissions.md`],
    b.files[`${d}/references/collaboration.md`],
    b.files[`${d}/references/webhooks.md`],
    b.files[`${d}/references/artifacts.md`],
  ].join('\n\n---\n\n');
}
