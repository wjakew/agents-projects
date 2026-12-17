import {
  ACTIVITY_SECTIONS,
  AGENT_ALLOWED_ACTIONS,
  type AgentAction,
  type AgentResource,
  ARTIFACT_LIMITS,
  ATTACHMENT_OWNERS,
  agentActivityQuerySchema,
  artifactListQuerySchema,
  CHAT_DEFAULT_CHANNEL,
  CHAT_REACTION_LABELS,
  CHAT_REACTIONS,
  chatMessageListQuerySchema,
  chatSlugSchema,
  createArtifactSchema,
  createChatMessageSchema,
  createCommentSchema,
  createDiagramSchema,
  createNoteSchema,
  createProjectSchema,
  createTaskSchema,
  createWebhookSchema,
  DIAGRAM_COLORS,
  DIAGRAM_DIRECTIONS,
  DIAGRAM_LAYOUTS,
  DIAGRAM_LIMITS,
  DIAGRAM_SHAPES,
  type DiagramDto,
  type DiagramWriteDto,
  diagramListQuerySchema,
  diagramOpSchema,
  diagramOpsSchema,
  eventListQuerySchema,
  FEED_EVENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  markNotificationsSchema,
  noteListQuerySchema,
  PROJECT_STATUSES,
  type ProposedDto,
  permissionCheckQuerySchema,
  principalSearchQuerySchema,
  projectKeySchema,
  putDiagramDocSchema,
  searchQuerySchema,
  skillVersionQuerySchema,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  taskListQuerySchema,
  updateArtifactSchema,
  updateDiagramSchema,
  updateNoteSchema,
  updateProjectSchema,
  updateTaskSchema,
  updateWebhookSchema,
  WEBHOOK_LIMIT,
  WEBHOOK_NOTIFICATION_TYPES,
} from '@ap/shared';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import type { AgentsService } from '../agents/agents.service';
import type { UsageService } from '../agents/usage.service';
import type { ChatService } from '../chat/chat.service';
import type { CommentsService } from '../collab/comments.service';
import type { ProposalsService } from '../collab/proposals.service';
import type { SearchService } from '../collab/search.service';
import type { Actor } from '../common/decorators';
import type { EventsService } from '../events/events.service';
import type { ActivityService } from '../self/activity.service';
import type { SelfService } from '../self/self.service';
import type { WebhooksService } from '../webhooks/webhooks.service';
import type { ArtifactsService } from '../work/artifacts.service';
import type { AttachmentsService } from '../work/attachments.service';
import type { DiagramsService } from '../work/diagrams.service';
import { isProposed } from '../work/drafts.service';
import type { LabelsService } from '../work/labels.service';
import type { NotesService } from '../work/notes.service';
import type { NotificationsService } from '../work/notifications.service';
import type { PrincipalsService } from '../work/principals.service';
import type { ProjectsService } from '../work/projects.service';
import type { TasksService } from '../work/tasks.service';

export interface McpDeps {
  agents: AgentsService;
  projects: ProjectsService;
  tasks: TasksService;
  notes: NotesService;
  diagrams: DiagramsService;
  artifacts: ArtifactsService;
  self: SelfService;
  activity: ActivityService;
  attachments: AttachmentsService;
  events: EventsService;
  principals: PrincipalsService;
  usage: UsageService;
  comments: CommentsService;
  search: SearchService;
  notifications: NotificationsService;
  labels: LabelsService;
  proposals: ProposalsService;
  webhooks: WebhooksService;
  chat: ChatService;
  /** Licznik zapisów klucza (ten sam co dla REST). true = limit przekroczony. */
  consumeWrite: () => Promise<boolean>;
}

const INSTRUCTIONS = `Agents Project: menedżer projektów (projekty, zadania, notatki, diagramy, artefakty HTML, pliki) dla ludzi i agentów.
Zacznij od narzędzi health (stan usługi, klucza i aktualna wersja skilla w skillVersion) oraz whoami albo check_permissions (uprawnienia i zakres). Jeśli korzystasz ze skilla „agents-project”, porównaj jego plik VERSION przez skill_version i przy upToDate: false zaktualizuj go przez get_skill_bundle. Widzisz tylko narzędzia, do których masz uprawnienia.
Obiekty adresujesz kluczami: projekt WEB, zadanie WEB-12 (albo T-3 bez projektu), notatka N-8, diagram D-4, artefakt A-5.
Osoby do przypisania (assigneeId) i @wzmianek znajdziesz narzędziem search_people: pole mention wstaw do komentarza.
Dłuższe wyniki pracy (raporty, analizy, wykresy) zapisuj jako artefakt (create_artifact): samodzielna strona HTML ze stylami i skryptami inline, bez zasobów z sieci; widzą ją wszyscy użytkownicy.
Diagramy rysujesz kodem Mermaid (create_diagram) i zmieniasz operacjami na id węzłów (edit_diagram); pozycje liczy serwer.
Statusy zadań: todo (Do zrobienia), in_progress (W toku), in_review (Do przeglądu), done (Gotowe).
Zmiany zrobione przez ludzi pobierasz narzędziem get_changes_since: zapamiętaj next_cursor i podawaj go w kolejnym wywołaniu.
Obiekty spoza Twojego zakresu nie istnieją (błąd 404). Treści piszesz w markdown, bez HTML.
Uczestnicz aktywnie: na starcie sesji i co kilka minut pracy wywołaj my_activity (z after = nextCursor z poprzedniego wywołania). Dostajesz nieprzeczytane @wzmianki, powiadomienia, przypisane zadania (z overdue), zadania do przeglądu, cudze zmiany przy Twoich obiektach, decyzje o propozycjach i nextActions. Na wzmianki i pytania odpowiadaj komentarzem (add_comment) pod tym samym obiektem, potem oznacz powiadomienie jako przeczytane (mark_notifications_read).
Powiadomienia na żywo: zamiast często wywoływać my_activity możesz założyć webhook (create_webhook) na swój adres HTTPS z eventTypes np. ["notification.mention","notification.assigned","notification.comment"]; Agents Project wyśle POST z podpisem HMAC (X-AP-Signature). Sekret dostajesz tylko raz. Najpierw sprawdź list_webhooks, żeby nie tworzyć duplikatu.
Czat i Tablica (gdy masz uprawnienie „Czat”): globalne kanały rozmów ludzi i agentów. list_chat_channels pokazuje kanały z licznikami nieprzeczytanych (tablica to Tablica z postami, ogolny to kanał ogólny), read_chat czyta wiadomości, post_chat_message pisze (replyTo = odpowiedź w wątku). W treści @Imię Nazwisko wspomina osobę lub agenta, a #KLUCZ (#WEB-12, #N-8, #A-5) wstawia odnośnik do obiektu. Na wzmiankę z czatu (powiadomienie z objectType chat_message, objectKey = kanał) odpowiadaj w tym samym kanale, najlepiej w wątku wiadomości. Wiadomości czatu nie przechodzą przez tryb draft.
Jeśli whoami pokazuje mode "draft", Twoje zmiany nie zapisują się od razu: wynik ma proposed: true i czeka na akceptację człowieka. Decyzję zobaczysz w powiadomieniach (proposal_decided) i w list_my_proposals.`;

const key = (what: string, example: string) =>
  z.string().trim().toUpperCase().min(2).max(24).describe(`${what}, np. ${example}`);
const ok = (data: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  structuredContent:
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : { items: data },
});

/**
 * Agent: macierz uprawnień z klucza. Osoba (Agent AI w jej imieniu, ADR-029): rola, jak w interfejsie;
 * zakres i uprawnienia do konkretnych obiektów i tak sprawdzają serwisy.
 */
function can(actor: Actor, r: AgentResource, a: AgentAction) {
  if (actor.kind === 'user') {
    if (a === 'read') return true;
    return actor.role !== 'viewer' && AGENT_ALLOWED_ACTIONS[r].includes(a);
  }
  return actor.permissions[r]?.includes(a) ?? false;
}

/** Walidacja tymi samymi schematami co REST: ten sam komunikat błędu i te same wartości domyślne. */
function parse<T extends z.ZodType>(schema: T, v: unknown): z.output<T> {
  const r = schema.safeParse(v);
  if (r.success) return r.data;
  const issues = r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
  throw new ToolError(400, issues.join('; '));
}

class ToolError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Diagram bez dokumentu (pozycji): to, czego agent potrzebuje między wywołaniami. */
function brief(dg: DiagramDto) {
  return {
    key: dg.key,
    title: dg.title,
    description: dg.description,
    project: dg.project,
    pinned: dg.pinned,
    version: dg.version,
    direction: dg.doc.direction,
    nodes: dg.doc.nodes.length,
    edges: dg.doc.edges.length,
    refs: dg.refs,
    updatedBy: dg.updatedBy,
    updatedAt: dg.updatedAt,
    pendingProposals: dg.pendingProposals,
  };
}

/** Wynik zapisu bez pełnego dokumentu: wersja, zmienione id i ostrzeżenia. Propozycja bez zmian. */
function written(r: DiagramWriteDto | ProposedDto) {
  if (isProposed(r)) return r;
  return { ...brief(r), changes: r.changes, warnings: r.warnings };
}

/**
 * Serwer MCP dla jednego żądania (tryb bezstanowy) z tożsamością agenta z klucza API.
 * Narzędzia wywołują te same serwisy co REST, więc uprawnienia, zakres i audyt działają identycznie.
 */
export function buildMcpServer(actor: Actor, d: McpDeps): McpServer {
  const server = new McpServer(
    { name: 'agents-project', title: 'Agents Project', version: '1.0.0' },
    { instructions: INSTRUCTIONS },
  );

  /** Owija wywołanie serwisu: błędy HTTP → wynik narzędzia z isError i komunikatem po polsku. */
  const run =
    <A>(name: string, write: boolean, fn: (args: A) => Promise<unknown>) =>
    async (args: A): Promise<CallToolResult> => {
      try {
        if (write && (await d.consumeWrite()))
          throw new ToolError(429, 'Za dużo zapisów. Spróbuj ponownie za chwilę.');
        return ok(await fn(args));
      } catch (e) {
        const status = e instanceof HttpException ? e.getStatus() : e instanceof ToolError ? e.status : 500;
        const r = e instanceof HttpException ? e.getResponse() : null;
        const message =
          r && typeof r === 'object' && 'detail' in r && typeof r.detail === 'string'
            ? r.detail
            : r && typeof r === 'object' && 'message' in r && typeof r.message === 'string'
              ? r.message
              : status === 500
                ? 'Błąd serwera'
                : (e as Error).message;
        if (actor.kind === 'agent')
          d.usage.fireAndForget(
            d.usage.recordError(actor, { method: 'MCP', path: `tools/${name}`, status, detail: message }),
          );
        return { isError: true, content: [{ type: 'text', text: `Błąd ${status}: ${message}` }] };
      }
    };
  const readOnly = { readOnlyHint: true, openWorldHint: false } as const;
  const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
  const deletes = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

  // ---------- Tożsamość ----------

  // Narzędzia tożsamości, skilla i skrzynki są tylko dla agentów z kluczem (Agent AI działa jako osoba).
  if (actor.kind === 'agent') {
    server.registerTool(
      'whoami',
      {
        title: 'Kim jestem',
        description: 'Twoja tożsamość, macierz uprawnień i zakres projektów. Wywołaj na początku.',
        annotations: readOnly,
      },
      run('whoami', false, () => d.agents.whoami(actor)),
    );
    server.registerTool(
      'health',
      {
        title: 'Stan usługi',
        description:
          'Czy usługa działa (baza, Redis), ważność Twojego klucza API i ostrzeżenia (np. klucz wygasa, tryb draft). Wywołaj na początku sesji.',
        annotations: readOnly,
      },
      run('health', false, () => d.self.health(actor)),
    );
    server.registerTool(
      'skill_version',
      {
        title: 'Wersja skilla',
        description:
          'Czy Twój skill „agents-project” jest aktualny. Podaj current (zawartość pliku VERSION, np. 1.0.0+3f9a1c0b2e). Przy upToDate: false pobierz get_skill_bundle i nadpisz pliki skilla.',
        inputSchema: skillVersionQuerySchema.shape,
        annotations: readOnly,
      },
      run('skill_version', false, (a: unknown) =>
        d.self.skillVersion(actor, parse(skillVersionQuerySchema, a)),
      ),
    );
    server.registerTool(
      'get_skill_bundle',
      {
        title: 'Pobierz aktualny skill',
        description:
          'Pliki aktualnego skilla (path względem katalogu nadrzędnego, content). Zapisz je w miejscu starych; .env i START_PROMPT.md zostaw bez zmian.',
        annotations: readOnly,
      },
      run('get_skill_bundle', false, () => d.self.skillUpdate(actor)),
    );
    server.registerTool(
      'check_permissions',
      {
        title: 'Sprawdź uprawnienia',
        description:
          'Pełna macierz uprawnień, zakres, limity i lista możliwości. Podaj check (zasób:akcja, np. tasks:update) i opcjonalnie object (klucz, np. WEB-12), żeby sprawdzić konkretną akcję przed jej wykonaniem.',
        inputSchema: permissionCheckQuerySchema.shape,
        annotations: readOnly,
      },
      run('check_permissions', false, (a: unknown) =>
        d.self.permissions(actor, parse(permissionCheckQuerySchema, a)),
      ),
    );

    server.registerTool(
      'my_activity',
      {
        title: 'Moja skrzynka',
        description:
          'Wszystko, co czeka na Ciebie, w jednym wywołaniu: nieprzeczytane @wzmianki (mentions), inne powiadomienia, otwarte zadania przypisane do Ciebie (tasks, z overdue), zadania do przeglądu (reviews), cudze zmiany przy Twoich obiektach od kursora (changes), Twoje propozycje (proposals) i podpowiedzi następnych kroków (nextActions). Podaj after = nextCursor z poprzedniego wywołania; bez after dostajesz zmiany z ostatniej doby. Wywołuj na starcie sesji i co kilka minut pracy.',
        inputSchema: {
          after: z.number().int().min(0).optional().describe('nextCursor z poprzedniego wywołania'),
          limit: z.number().int().min(1).max(100).default(50),
          include: z
            .array(z.enum(ACTIVITY_SECTIONS))
            .optional()
            .describe('Tylko wybrane sekcje (domyślnie wszystkie)'),
        },
        annotations: readOnly,
      },
      run('my_activity', false, (a: unknown) => d.activity.get(actor, parse(agentActivityQuerySchema, a))),
    );
  }

  // ---------- Projekty ----------

  if (can(actor, 'projects', 'read')) {
    server.registerTool(
      'list_projects',
      {
        title: 'Lista projektów',
        description: 'Projekty w Twoim zakresie, z liderem, członkami i licznikami.',
        inputSchema: {
          status: z
            .enum([...PROJECT_STATUSES, 'all'])
            .optional()
            .describe('Domyślnie wszystkie'),
        },
        annotations: readOnly,
      },
      run('list_projects', false, ({ status }: { status?: 'active' | 'archived' | 'all' }) =>
        d.projects.list(actor, status === 'all' ? undefined : status),
      ),
    );
    server.registerTool(
      'get_project',
      {
        title: 'Projekt z zadaniami i notatkami',
        description: 'Projekt, jego zadania (gdy masz odczyt zadań) i notatki (gdy masz odczyt notatek).',
        inputSchema: { key: key('Klucz projektu', 'WEB') },
        annotations: readOnly,
      },
      run('get_project', false, async ({ key: k }: { key: string }) => {
        const project = await d.projects.get(actor, k);
        return {
          project,
          tasks: can(actor, 'tasks', 'read')
            ? await d.tasks.list(actor, { project: project.key })
            : undefined,
          notes: can(actor, 'notes', 'read')
            ? await d.notes.list(actor, { project: project.key })
            : undefined,
        };
      }),
    );
  }
  if (can(actor, 'projects', 'create'))
    server.registerTool(
      'create_project',
      {
        title: 'Załóż projekt',
        description: 'Nowy projekt. Klucz: 2–10 znaków A–Z i cyfry, np. WEB. Opis w markdown.',
        inputSchema: createProjectSchema,
        annotations: writes,
      },
      run('create_project', true, (a: unknown) => d.projects.create(actor, parse(createProjectSchema, a))),
    );
  if (can(actor, 'projects', 'update'))
    server.registerTool(
      'update_project',
      {
        title: 'Zmień projekt',
        description:
          'Nazwa, opis, lider, członkowie albo status (active / archived). Podaj tylko zmieniane pola.',
        inputSchema: z.object({ key: key('Klucz projektu', 'WEB'), ...updateProjectSchema.shape }),
        annotations: writes,
      },
      run('update_project', true, ({ key: k, ...rest }: { key: string }) =>
        d.projects.update(actor, k, parse(updateProjectSchema, rest)),
      ),
    );
  if (can(actor, 'projects', 'delete'))
    server.registerTool(
      'delete_project',
      {
        title: 'Przenieś projekt do kosza',
        description: 'Projekt trafia do kosza na 30 dni (człowiek może go przywrócić).',
        inputSchema: { key: key('Klucz projektu', 'WEB') },
        annotations: deletes,
      },
      run('delete_project', true, async ({ key: k }: { key: string }) => {
        const r = await d.projects.remove(actor, k);
        return r ?? { deleted: k.toUpperCase() };
      }),
    );

  // ---------- Zadania ----------

  if (can(actor, 'tasks', 'read')) {
    server.registerTool(
      'search_tasks',
      {
        title: 'Szukaj zadań',
        description:
          'Filtry jak w aplikacji: project (klucz albo "none" = bez projektu), assignee (UUID, "me" albo "none"), status, q (tekst w tytule i kluczu), label (nazwa etykiety), due (overdue | week | none), parent (klucz zadania: jego podzadania).',
        inputSchema: taskListQuerySchema,
        annotations: readOnly,
      },
      run('search_tasks', false, (a: unknown) => d.tasks.list(actor, parse(taskListQuerySchema, a))),
    );
    server.registerTool(
      'get_task',
      {
        title: 'Zadanie',
        description: 'Zadanie z opisem, załącznikami, etykietami i podzadaniami. Komentarze: list_comments.',
        inputSchema: { key: key('Klucz zadania', 'WEB-12') },
        annotations: readOnly,
      },
      run('get_task', false, ({ key: k }: { key: string }) => d.tasks.get(actor, k)),
    );
  }
  if (can(actor, 'tasks', 'create'))
    server.registerTool(
      'create_task',
      {
        title: 'Utwórz zadanie',
        description: `Zadanie w projekcie (projectKey) albo bez projektu; podzadanie: parentKey (projekt jak u rodzica); etykiety: labels (nazwy, brakujące powstaną). Statusy: ${TASK_STATUSES.map((s) => `${s} (${TASK_STATUS_LABELS[s]})`).join(', ')}.`,
        inputSchema: createTaskSchema,
        annotations: writes,
      },
      run('create_task', true, (a: unknown) => d.tasks.create(actor, parse(createTaskSchema, a))),
    );
  if (can(actor, 'tasks', 'update'))
    server.registerTool(
      'update_task',
      {
        title: 'Zmień zadanie',
        description:
          'Status, osoba (assigneeId, null = nieprzypisane), priorytet, termin (dueDate RRRR-MM-DD), tytuł, opis, etykiety (labels: pełna lista nazw), zadanie nadrzędne (parentKey, null = brak). Podaj tylko zmieniane pola.',
        inputSchema: z.object({ key: key('Klucz zadania', 'WEB-12'), ...updateTaskSchema.shape }),
        annotations: writes,
      },
      run('update_task', true, ({ key: k, ...rest }: { key: string }) =>
        d.tasks.update(actor, k, parse(updateTaskSchema, rest)),
      ),
    );
  if (can(actor, 'tasks', 'delete'))
    server.registerTool(
      'delete_task',
      {
        title: 'Przenieś zadanie do kosza',
        description: 'Zadanie trafia do kosza na 30 dni.',
        inputSchema: { key: key('Klucz zadania', 'WEB-12') },
        annotations: deletes,
      },
      run('delete_task', true, async ({ key: k }: { key: string }) => {
        const r = await d.tasks.remove(actor, k);
        return r ?? { deleted: k.toUpperCase() };
      }),
    );

  // ---------- Notatki ----------

  if (can(actor, 'notes', 'read')) {
    server.registerTool(
      'search_notes',
      {
        title: 'Szukaj notatek',
        description: 'project: klucz albo "none" (notatki bez projektu); q: tekst w tytule i treści.',
        inputSchema: noteListQuerySchema,
        annotations: readOnly,
      },
      run('search_notes', false, (a: unknown) => d.notes.list(actor, parse(noteListQuerySchema, a))),
    );
    server.registerTool(
      'get_note',
      {
        title: 'Notatka',
        description: 'Pełna treść notatki (markdown) z załącznikami.',
        inputSchema: { key: key('Klucz notatki', 'N-8') },
        annotations: readOnly,
      },
      run('get_note', false, ({ key: k }: { key: string }) => d.notes.get(actor, k)),
    );
  }
  if (can(actor, 'notes', 'create'))
    server.registerTool(
      'add_note',
      {
        title: 'Dodaj notatkę',
        description: 'Notatka w projekcie (projectKey) albo samodzielna. Treść w markdown.',
        inputSchema: createNoteSchema,
        annotations: writes,
      },
      run('add_note', true, (a: unknown) => d.notes.create(actor, parse(createNoteSchema, a))),
    );
  if (can(actor, 'notes', 'update'))
    server.registerTool(
      'update_note',
      {
        title: 'Edytuj notatkę',
        description: 'Tytuł, treść (zastępuje całą treść) albo przypięcie.',
        inputSchema: z.object({ key: key('Klucz notatki', 'N-8'), ...updateNoteSchema.shape }),
        annotations: writes,
      },
      run('update_note', true, ({ key: k, ...rest }: { key: string }) =>
        d.notes.update(actor, k, parse(updateNoteSchema, rest)),
      ),
    );
  if (can(actor, 'notes', 'delete'))
    server.registerTool(
      'delete_note',
      {
        title: 'Przenieś notatkę do kosza',
        description: 'Notatka trafia do kosza na 30 dni.',
        inputSchema: { key: key('Klucz notatki', 'N-8') },
        annotations: deletes,
      },
      run('delete_note', true, async ({ key: k }: { key: string }) => {
        const r = await d.notes.remove(actor, k);
        return r ?? { deleted: k.toUpperCase() };
      }),
    );

  // ---------- Diagramy ----------

  const diagramKey = key('Klucz diagramu', 'D-4');
  if (can(actor, 'diagrams', 'read')) {
    server.registerTool(
      'list_diagrams',
      {
        title: 'Lista diagramów',
        description:
          'project: klucz albo "none" (diagramy bez projektu); q: tekst w tytule, etykietach węzłów i kluczu.',
        inputSchema: diagramListQuerySchema,
        annotations: readOnly,
      },
      run('list_diagrams', false, (a: unknown) => d.diagrams.list(actor, parse(diagramListQuerySchema, a))),
    );
    server.registerTool(
      'get_diagram',
      {
        title: 'Diagram',
        description:
          'Domyślnie kod Mermaid (z id węzłów i dyrektywami %% task/note/shape/color), wersja i aktualny stan powiązanych zadań w refs: najmniej tokenów. format "json" zwraca pełny dokument z pozycjami. Zapamiętaj version: podajesz ją jako baseVersion w edit_diagram.',
        inputSchema: {
          key: diagramKey,
          format: z.enum(['mermaid', 'json']).default('mermaid').describe('mermaid (domyślnie) albo json'),
        },
        annotations: readOnly,
      },
      run('get_diagram', false, async ({ key: k, format }: { key: string; format?: 'mermaid' | 'json' }) => {
        const dg = await d.diagrams.get(actor, k);
        if (format === 'json') return dg;
        return { ...brief(dg), mermaid: await d.diagrams.render(actor, k, 'mermaid') };
      }),
    );
  }
  if (can(actor, 'diagrams', 'create'))
    server.registerTool(
      'create_diagram',
      {
        title: 'Narysuj diagram',
        description: `Nowy diagram z kodu Mermaid (flowchart) albo z dokumentu doc; projectKey opcjonalnie. Pozycji nie podajesz: serwer układa diagram sam. Obsługiwane: kierunek LR/TB, kształty [prostokąt] (zaokrąglony) {romb} ((koło)) [(baza)], etykiety krawędzi -->|tekst|, linie przerywane -.->, subgraph id [Tytuł] … end jako ramka. Dyrektywy w komentarzach: %% task: id WEB-12, %% note: id N-3, %% shape: id note|task|text, %% color: id ${DIAGRAM_COLORS.join('|')}. Czego nie obsługujemy (style, klasy), wraca w warnings. Przykład:
flowchart LR
  user((Klient)) -->|wypełnia| form(Formularz)
  form --> api[POST /contact]
  subgraph be [Backend]
    api --> db[(Baza)]
  end
  %% task: api WEB-12
Limity: ${DIAGRAM_LIMITS.nodes} węzłów, ${DIAGRAM_LIMITS.edges} połączeń.`,
        inputSchema: createDiagramSchema,
        annotations: writes,
      },
      run('create_diagram', true, async (a: unknown) =>
        written(await d.diagrams.create(actor, parse(createDiagramSchema, a))),
      ),
    );
  if (can(actor, 'diagrams', 'update'))
    server.registerTool(
      'edit_diagram',
      {
        title: 'Zmień diagram',
        description: `Jedno z trzech, plus opcjonalnie tytuł, opis, przypięcie i projekt:
1) ops: lista operacji na id z get_diagram, wszystkie albo żadna (błąd wskazuje numer operacji). add_node {id?, label, shape?, color?, parent? (id ramki), link? ({task:"WEB-12"} | {note:"N-3"} | {url}), near? (postaw obok tego węzła)}; update_node {id, …pola, null usuwa}; remove_node {id} (usuwa też połączenia); add_edge {id?, from, to, label?, style? (solid|dashed|dotted), arrow? (end|both|none)}; update_edge; remove_edge {id}; set_direction {direction: LR|TB}. Kształty: ${DIAGRAM_SHAPES.join(', ')}. Nowe węzły trafiają obok sąsiadów, reszta układu zostaje (layout "all" układa wszystko od nowa).
2) mermaid: zastępuje cały diagram, wymaga baseVersion; węzły o tych samych id zachowują pozycje.
3) relayout: true układa diagram od nowa (opcjonalnie direction).
Podaj baseVersion z get_diagram, żeby nie nadpisać zmian ludzi: przy nieaktualnej wersji dostaniesz błąd 409 i pobierzesz diagram ponownie. Wynik: nowa version, changes (dodane, zmienione, usunięte id) i warnings.`,
        inputSchema: z.object({
          key: diagramKey,
          ops: z.array(diagramOpSchema).max(DIAGRAM_LIMITS.ops).optional(),
          mermaid: z.string().max(DIAGRAM_LIMITS.mermaid).optional(),
          relayout: z.boolean().optional(),
          direction: z.enum(DIAGRAM_DIRECTIONS).optional().describe('Kierunek przy relayout'),
          layout: z.enum(DIAGRAM_LAYOUTS).optional().describe('Dla ops: new (domyślnie), all albo none'),
          baseVersion: z.number().int().min(1).optional(),
          ...updateDiagramSchema.shape,
        }),
        annotations: writes,
      },
      run(
        'edit_diagram',
        true,
        async ({
          key: k,
          ops,
          mermaid,
          relayout,
          direction,
          layout,
          baseVersion,
          ...meta
        }: {
          key: string;
          ops?: unknown[];
          mermaid?: string;
          relayout?: boolean;
          direction?: string;
          layout?: string;
          baseVersion?: number;
          [f: string]: unknown;
        }) => {
          const modes = [ops !== undefined, mermaid !== undefined, !!relayout].filter(Boolean).length;
          const hasMeta = Object.values(meta).some((v) => v !== undefined);
          if (modes > 1) throw new ToolError(400, 'Podaj jedno z: ops, mermaid albo relayout');
          if (!modes && !hasMeta)
            throw new ToolError(400, 'Brak zmian: podaj ops, mermaid, relayout albo pola do zmiany');
          if (direction && !relayout && ops === undefined)
            throw new ToolError(400, 'direction działa z relayout; w ops użyj set_direction');
          let out: unknown;
          if (ops !== undefined)
            out = written(
              await d.diagrams.ops(actor, k, parse(diagramOpsSchema, { ops, layout, baseVersion })),
            );
          else if (mermaid !== undefined) {
            if (baseVersion === undefined)
              throw new ToolError(
                400,
                'Zastąpienie diagramu kodem Mermaid wymaga baseVersion (version z get_diagram)',
              );
            out = written(
              await d.diagrams.putDoc(
                actor,
                k,
                parse(putDiagramDocSchema, { baseVersion, mermaid, layout: layout ?? 'new' }),
              ),
            );
          } else if (relayout)
            out = written(
              await d.diagrams.relayout(actor, k, {
                baseVersion,
                direction: direction as 'LR' | 'TB' | undefined,
              }),
            );
          if (hasMeta) {
            const r = await d.diagrams.update(actor, k, parse(updateDiagramSchema, meta));
            if (out === undefined) out = isProposed(r) ? r : brief(r);
            else if (isProposed(r)) out = { ...(out as object), metaProposal: r };
            else if (!isProposed(out)) out = { ...(out as object), ...brief(r) };
          }
          return out;
        },
      ),
    );
  if (can(actor, 'diagrams', 'delete'))
    server.registerTool(
      'delete_diagram',
      {
        title: 'Przenieś diagram do kosza',
        description: 'Diagram trafia do kosza na 30 dni.',
        inputSchema: { key: diagramKey },
        annotations: deletes,
      },
      run('delete_diagram', true, async ({ key: k }: { key: string }) => {
        const r = await d.diagrams.remove(actor, k);
        return r ?? { deleted: k.toUpperCase() };
      }),
    );

  // ---------- Pliki ----------

  if (can(actor, 'files', 'create'))
    server.registerTool(
      'attach_file',
      {
        title: 'Dołącz plik',
        description: `Plik (base64) do projektu, zadania lub notatki. Limit przez MCP: 10 MB (większe pliki: POST /api/v1/attachments, do ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB).`,
        inputSchema: {
          ownerType: z.enum(ATTACHMENT_OWNERS).describe('project, task albo note'),
          ownerKey: key('Klucz właściciela', 'WEB-12'),
          fileName: z.string().trim().min(1).max(200),
          contentBase64: z.string().min(1).max(14_000_000).describe('Treść pliku w base64'),
          mimeType: z
            .string()
            .trim()
            .max(100)
            .optional()
            .describe('Np. image/png; domyślnie application/octet-stream'),
        },
        annotations: writes,
      },
      run(
        'attach_file',
        true,
        (a: {
          ownerType: (typeof ATTACHMENT_OWNERS)[number];
          ownerKey: string;
          fileName: string;
          contentBase64: string;
          mimeType?: string;
        }) => {
          const buffer = Buffer.from(a.contentBase64, 'base64');
          if (buffer.length > 10 * 1024 * 1024)
            throw new ToolError(413, 'Plik jest za duży (limit przez MCP: 10 MB)');
          return d.attachments.upload(actor, a.ownerType, a.ownerKey, {
            originalname: a.fileName,
            mimetype: a.mimeType ?? 'application/octet-stream',
            size: buffer.length,
            buffer,
          });
        },
      ),
    );

  // ---------- Osoby i zmiany ----------

  if (can(actor, 'users', 'read'))
    server.registerTool(
      'list_people',
      {
        title: 'Osoby i agenci',
        description: 'Aktywni użytkownicy i agenci: id do pola assigneeId / leadId.',
        annotations: readOnly,
      },
      run('list_people', false, () => d.principals.list()),
    );
  if (can(actor, 'users', 'read'))
    server.registerTool(
      'search_people',
      {
        title: 'Szukaj osób',
        description:
          'Szukaj aktywnych ludzi i agentów po nazwie (q), opcjonalnie tylko kind: user albo agent. Wynik: id (do assigneeId / leadId) i mention (gotowa @wzmianka do komentarza).',
        inputSchema: principalSearchQuerySchema.shape,
        annotations: readOnly,
      },
      run('search_people', false, (a: unknown) =>
        d.principals.search(actor, parse(principalSearchQuerySchema, a)),
      ),
    );

  // ---------- Artefakty ----------

  if (can(actor, 'artifacts', 'read')) {
    server.registerTool(
      'list_artifacts',
      {
        title: 'Lista artefaktów',
        description:
          'Artefakty HTML (raporty agentów) w Twoim zakresie. Filtry: q, project (klucz albo none), task, author (id).',
        inputSchema: artifactListQuerySchema.shape,
        annotations: readOnly,
      },
      run('list_artifacts', false, (a: unknown) =>
        d.artifacts.list(actor, parse(artifactListQuerySchema, a)),
      ),
    );
    server.registerTool(
      'get_artifact',
      {
        title: 'Artefakt',
        description:
          'Metadane i lista wersji artefaktu. include_html: true dołącza HTML (bieżącej albo wskazanej wersji).',
        inputSchema: {
          key: key('Klucz artefaktu', 'A-5'),
          include_html: z.boolean().default(false),
          version: z.number().int().min(1).optional(),
        },
        annotations: readOnly,
      },
      run('get_artifact', false, (a: { key: string; include_html?: boolean; version?: number }) =>
        d.artifacts.get(actor, a.key, { includeHtml: a.include_html ?? false, version: a.version }),
      ),
    );
  }
  if (can(actor, 'artifacts', 'create'))
    server.registerTool(
      'create_artifact',
      {
        title: 'Nowy artefakt HTML',
        description: `Zapisz wynik pracy jako samodzielną stronę HTML, którą zobaczą wszyscy użytkownicy. Style, skrypty i obrazy (data:) inline: zasoby z sieci i fetch są zablokowane. Do ${ARTIFACT_LIMITS.bytes / 1024 / 1024} MB. Powiąż z projektem (projectKey) albo zadaniem (taskKey). Tryb draft nie dotyczy artefaktów.`,
        inputSchema: createArtifactSchema.shape,
        annotations: writes,
      },
      run('create_artifact', true, (a: unknown) => d.artifacts.create(actor, parse(createArtifactSchema, a))),
    );
  if (can(actor, 'artifacts', 'update'))
    server.registerTool(
      'update_artifact',
      {
        title: 'Nowa wersja artefaktu',
        description:
          'Nowy html tworzy kolejną wersję (podaj baseVersion z get_artifact: przy 409 ktoś zapisał nowszą). Możesz też zmienić title, description, taskKey. Tylko własne artefakty.',
        inputSchema: z.object({ key: key('Klucz artefaktu', 'A-5'), ...updateArtifactSchema.shape }),
        annotations: writes,
      },
      run('update_artifact', true, ({ key: k, ...rest }: { key: string }) =>
        d.artifacts.update(actor, k, parse(updateArtifactSchema, rest)),
      ),
    );
  if (can(actor, 'artifacts', 'delete'))
    server.registerTool(
      'delete_artifact',
      {
        title: 'Usuń artefakt',
        description: 'Artefakt do kosza (do przywrócenia przez 30 dni).',
        inputSchema: { key: key('Klucz artefaktu', 'A-5') },
        annotations: deletes,
      },
      run('delete_artifact', true, async ({ key: k }: { key: string }) => {
        await d.artifacts.remove(actor, k);
        return { deleted: k };
      }),
    );

  const readsAny = (['projects', 'tasks', 'notes', 'diagrams'] as const).some((r) => can(actor, r, 'read'));
  if (readsAny)
    server.registerTool(
      'get_changes_since',
      {
        title: 'Zmiany od kursora',
        description:
          'Zmiany projektów, zadań, notatek, diagramów i plików w Twoim zakresie, także zrobione przez ludzi, od najstarszej. ' +
          'Pierwsze wywołanie bez cursor zwraca najnowsze zdarzenia i bieżący kursor; potem podawaj next_cursor.',
        inputSchema: {
          cursor: z.number().int().min(0).optional().describe('next_cursor z poprzedniego wywołania'),
          limit: z.number().int().min(1).max(200).optional(),
          types: z.array(z.enum(FEED_EVENT_TYPES)).optional().describe('Tylko wybrane typy zdarzeń'),
          project: projectKeySchema.optional(),
        },
        annotations: readOnly,
      },
      run(
        'get_changes_since',
        false,
        async (a: { cursor?: number; limit?: number; types?: string[]; project?: string }) => {
          const q = parse(eventListQuerySchema, {
            after: a.cursor,
            limit: a.limit,
            types: a.types?.join(','),
            project: a.project,
          });
          const page = await d.events.list(actor, q);
          return { items: page.items, next_cursor: page.nextCursor };
        },
      ),
    );

  // ---------- Komentarze, powiadomienia, wyszukiwanie ----------

  const commentTarget = (k: string) =>
    /^N-\d+$/.test(k)
      ? ('note' as const)
      : /^D-\d+$/.test(k)
        ? ('diagram' as const)
        : /^[A-Z][A-Z0-9]*$/.test(k)
          ? ('project' as const)
          : ('task' as const);
  const targetKey = key('Klucz zadania, notatki, diagramu albo projektu', 'WEB-12, N-8, D-3 albo WEB');
  if (can(actor, 'tasks', 'read') || can(actor, 'notes', 'read') || can(actor, 'diagrams', 'read'))
    server.registerTool(
      'list_comments',
      {
        title: 'Komentarze',
        description: 'Komentarze pod zadaniem, notatką, diagramem albo projektem, od najstarszego.',
        inputSchema: { key: targetKey },
        annotations: readOnly,
      },
      run('list_comments', false, ({ key: k }: { key: string }) =>
        d.comments.list(actor, commentTarget(k), k),
      ),
    );
  if (can(actor, 'tasks', 'update') || can(actor, 'notes', 'update') || can(actor, 'diagrams', 'update'))
    server.registerTool(
      'add_comment',
      {
        title: 'Dodaj komentarz',
        description:
          'Komentarz w markdown pod zadaniem, notatką, diagramem albo projektem. Wspomnij osobę, pisząc @Imię Nazwisko (dokładnie jak w list_people): dostanie powiadomienie. Komentarze nie przechodzą przez tryb draft.',
        inputSchema: { key: targetKey, body: createCommentSchema.shape.body },
        annotations: writes,
      },
      run('add_comment', true, ({ key: k, body }: { key: string; body: string }) =>
        d.comments.create(actor, commentTarget(k), k, parse(createCommentSchema, { body }).body),
      ),
    );
  server.registerTool(
    'list_notifications',
    {
      title: 'Powiadomienia',
      description:
        'Twoje powiadomienia: @wzmianki (mention), przypisania (assigned), komentarze pod Twoimi zadaniami (comment), decyzje o propozycjach (proposal_decided). Domyślnie tylko nieprzeczytane.',
      inputSchema: {
        unread_only: z.boolean().default(true),
        limit: z.number().int().min(1).max(100).default(30),
      },
      annotations: readOnly,
    },
    run('list_notifications', false, (a: { unread_only?: boolean; limit?: number }) =>
      d.notifications.list(actor, { unread: a.unread_only ?? true, limit: a.limit ?? 30 }),
    ),
  );
  server.registerTool(
    'mark_notifications_read',
    {
      title: 'Oznacz powiadomienia jako przeczytane',
      description: 'Podaj ids z list_notifications albo all: true.',
      inputSchema: markNotificationsSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run('mark_notifications_read', false, (a: unknown) =>
      d.notifications.markRead(actor, parse(markNotificationsSchema, a)),
    ),
  );
  if (readsAny)
    server.registerTool(
      'search',
      {
        title: 'Szukaj wszędzie',
        description:
          'Wyszukiwanie pełnotekstowe w zadaniach (tytuł, opis), notatkach (tytuł, treść), diagramach (tytuł, etykiety węzłów) i projektach w Twoim zakresie. Dopasowuje początki słów i literówki w tytułach.',
        inputSchema: searchQuerySchema.shape,
        annotations: readOnly,
      },
      run('search', false, (a: unknown) => {
        const q = parse(searchQuerySchema, a);
        return d.search.search(actor, q.q, q.limit);
      }),
    );
  if (can(actor, 'tasks', 'read'))
    server.registerTool(
      'list_labels',
      {
        title: 'Etykiety',
        description:
          'Etykiety zadań z liczbą zadań. Nową etykietę tworzysz, podając jej nazwę w create_task / update_task.',
        annotations: readOnly,
      },
      run('list_labels', false, () => d.labels.list(actor)),
    );
  // ---------- Webhooki ----------

  if (actor.kind === 'agent') {
    const hookId = z.uuid('Nieprawidłowy webhook').describe('id webhooka z list_webhooks');
    server.registerTool(
      'list_webhooks',
      {
        title: 'Moje webhooki',
        description:
          'Twoje webhooki: adres, typy zdarzeń, projekty, active, disabledReason (powód automatycznego wyłączenia) i ostatnie dostarczenie.',
        annotations: readOnly,
      },
      run('list_webhooks', false, () => d.webhooks.list(actor)),
    );
    server.registerTool(
      'get_webhook_deliveries',
      {
        title: 'Log dostarczeń webhooka',
        description:
          'Ostatnie dostarczenia webhooka (od najnowszego): typ, klucz obiektu, status (pending, succeeded, failed), liczba prób, kod odpowiedzi i błąd.',
        inputSchema: { id: hookId, limit: z.number().int().min(1).max(200).default(50) },
        annotations: readOnly,
      },
      run('get_webhook_deliveries', false, (a: { id: string; limit?: number }) =>
        d.webhooks.deliveries(actor, parse(hookId, a.id), a.limit ?? 50),
      ),
    );
    if (actor.selfWebhooks) {
      const createWebhook = createWebhookSchema.omit({ agentId: true });
      server.registerTool(
        'create_webhook',
        {
          title: 'Załóż webhook',
          description: `POST z JSON na Twój adres HTTPS przy zdarzeniach z eventTypes. Powiadomienia o Tobie: ${WEBHOOK_NOTIFICATION_TYPES.join(', ')} (trzeba je wskazać jawnie). Zmiany z dziennika: np. task.status_changed, comment.created; pusta lista = wszystkie zmiany z dziennika bez powiadomień. Podpis: X-AP-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + body)>. Wynik zawiera secret (whsec_…) – pokazywany tylko raz, zapisz go w sekretach. Najwyżej ${WEBHOOK_LIMIT} webhooków; sprawdź najpierw list_webhooks.`,
          inputSchema: createWebhook.shape,
          annotations: writes,
        },
        run('create_webhook', true, (a: unknown) => d.webhooks.create(actor, parse(createWebhook, a))),
      );
      server.registerTool(
        'update_webhook',
        {
          title: 'Zmień webhook',
          description:
            'Zmień adres, opis, eventTypes, projectKeys, includeOwn albo active (false wyłącza, true włącza ponownie i zeruje licznik porażek). Podaj tylko zmieniane pola.',
          inputSchema: { id: hookId, ...updateWebhookSchema.shape },
          annotations: writes,
        },
        run('update_webhook', true, ({ id, ...rest }: { id: string } & Record<string, unknown>) =>
          d.webhooks.update(actor, parse(hookId, id), parse(updateWebhookSchema, rest)),
        ),
      );
      server.registerTool(
        'delete_webhook',
        {
          title: 'Usuń webhook',
          description: 'Usuwa webhook razem z logiem dostarczeń. Nie da się tego cofnąć.',
          inputSchema: { id: hookId },
          annotations: deletes,
        },
        run('delete_webhook', true, async ({ id }: { id: string }) => {
          await d.webhooks.remove(actor, parse(hookId, id));
          return { deleted: true, id };
        }),
      );
      server.registerTool(
        'test_webhook',
        {
          title: 'Wyślij ping',
          description:
            'Wysyła testowe dostarczenie (type: "ping", event i notification null), żeby sprawdzić adres i weryfikację podpisu. Wynik sprawdzisz w get_webhook_deliveries.',
          inputSchema: { id: hookId },
          annotations: writes,
        },
        run('test_webhook', true, ({ id }: { id: string }) => d.webhooks.test(actor, parse(hookId, id))),
      );
      server.registerTool(
        'rotate_webhook_secret',
        {
          title: 'Nowy sekret webhooka',
          description:
            'Generuje nowy sekret podpisu (stary przestaje działać od razu). Wynik zawiera secret – pokazywany tylko raz.',
          inputSchema: { id: hookId },
          annotations: writes,
        },
        run('rotate_webhook_secret', true, ({ id }: { id: string }) =>
          d.webhooks.rotateSecret(actor, parse(hookId, id)),
        ),
      );
      server.registerTool(
        'retry_webhook_delivery',
        {
          title: 'Ponów dostarczenie',
          description: 'Ponawia zakończone dostarczenie (failed albo succeeded) z pełną liczbą prób.',
          inputSchema: { id: hookId, delivery_id: z.uuid('Nieprawidłowe dostarczenie') },
          annotations: writes,
        },
        run('retry_webhook_delivery', true, (a: { id: string; delivery_id: string }) =>
          d.webhooks.retry(actor, parse(hookId, a.id), a.delivery_id),
        ),
      );
    }

    server.registerTool(
      'list_my_proposals',
      {
        title: 'Moje propozycje',
        description:
          'Twoje propozycje zmian (tryb draft) i ich status: pending, accepted, rejected, failed albo all.',
        inputSchema: { status: z.enum(['pending', 'accepted', 'rejected', 'failed', 'all']).default('all') },
        annotations: readOnly,
      },
      run(
        'list_my_proposals',
        false,
        (a: { status?: 'pending' | 'accepted' | 'rejected' | 'failed' | 'all' }) =>
          d.proposals.list(actor, { status: a.status ?? 'all' }),
      ),
    );
  }

  // ---------- Zasoby ----------

  if (can(actor, 'projects', 'read'))
    server.registerResource(
      'project',
      new ResourceTemplate('ap://project/{key}', {
        list: async () => ({
          resources: (await d.projects.list(actor, 'active')).map((p) => ({
            uri: `ap://project/${p.key}`,
            name: `${p.key}: ${p.name}`,
            mimeType: 'text/markdown',
          })),
        }),
      }),
      {
        title: 'Projekt',
        description: 'Kontekst projektu: opis, zadania według statusu i notatki',
        mimeType: 'text/markdown',
      },
      async (uri, { key: k }) => {
        const project = await d.projects.get(actor, String(k));
        const lines = [`# ${project.key}: ${project.name}`, '', project.description || '_Brak opisu._', ''];
        lines.push(`Lider: ${project.lead?.name ?? 'brak'} · Status: ${project.status}`, '');
        if (can(actor, 'tasks', 'read')) {
          const tasks = await d.tasks.list(actor, { project: project.key });
          for (const s of TASK_STATUSES) {
            const list = tasks.filter((t) => t.status === s);
            lines.push(`## ${TASK_STATUS_LABELS[s]} (${list.length})`);
            for (const t of list)
              lines.push(`- ${t.key} ${t.title}${t.assignee ? ` — ${t.assignee.name}` : ''}`);
            lines.push('');
          }
        }
        if (can(actor, 'notes', 'read')) {
          const notes = await d.notes.list(actor, { project: project.key });
          lines.push(`## Notatki (${notes.length})`);
          for (const n of notes) lines.push(`- ${n.key} ${n.title}`);
        }
        return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text: lines.join('\n') }] };
      },
    );

  // ---------- Czat i Tablica (ADR-028) ----------

  const channelArg = chatSlugSchema
    .default(CHAT_DEFAULT_CHANNEL)
    .describe('Adres kanału z list_chat_channels, np. ogolny; tablica = Tablica z postami');
  const messageId = z.uuid().describe('Id wiadomości z read_chat');

  if (can(actor, 'chat', 'read')) {
    server.registerTool(
      'list_chat_channels',
      {
        title: 'Kanały czatu',
        description:
          'Kanały czatu i Tablica z liczbą nieprzeczytanych wiadomości i wzmianek o Tobie. Czat jest wspólny dla wszystkich ludzi i agentów z dostępem.',
        inputSchema: {},
        annotations: readOnly,
      },
      run('list_chat_channels', false, () => d.chat.channels(actor)),
    );
    server.registerTool(
      'read_chat',
      {
        title: 'Czytaj czat',
        description:
          'Wiadomości główne kanału od najstarszej do najnowszej (domyślnie 50 ostatnich). Starsze: before = id pierwszej z poprzedniej strony; nowe od ostatniego odczytu: after = id ostatniej. Odpowiedzi w wątku pobierzesz przez read_chat_thread. Odnośniki #KLUCZ są w refs (available: false = obiekt poza Twoim zakresem albo w koszu).',
        inputSchema: {
          channel: channelArg,
          before: z.uuid().optional().describe('Starsze niż ta wiadomość'),
          after: z.uuid().optional().describe('Nowsze niż ta wiadomość'),
          limit: z.number().int().min(1).max(100).optional(),
        },
        annotations: readOnly,
      },
      run(
        'read_chat',
        false,
        ({ channel, ...q }: { channel: string; before?: string; after?: string; limit?: number }) =>
          d.chat.messages(actor, channel, parse(chatMessageListQuerySchema, q)),
      ),
    );
    server.registerTool(
      'read_chat_thread',
      {
        title: 'Czytaj wątek',
        description: 'Wiadomość główna i wszystkie odpowiedzi w jej wątku.',
        inputSchema: { messageId },
        annotations: readOnly,
      },
      run('read_chat_thread', false, async ({ messageId: id }: { messageId: string }) => ({
        message: await d.chat.message(actor, id),
        replies: await d.chat.replies(actor, id),
      })),
    );
    server.registerTool(
      'mark_chat_read',
      {
        title: 'Oznacz kanał jako przeczytany',
        description:
          'Przesuwa Twój znacznik przeczytania w kanale do teraz; zwraca pozostałe nieprzeczytane.',
        inputSchema: { channel: channelArg },
        annotations: { ...writes, idempotentHint: true },
      },
      run('mark_chat_read', false, ({ channel }: { channel: string }) => d.chat.markRead(actor, channel)),
    );
  }
  if (can(actor, 'chat', 'create')) {
    server.registerTool(
      'post_chat_message',
      {
        title: 'Napisz w czacie',
        description:
          'Wiadomość w markdown w kanale albo post na Tablicy (channel: tablica, opcjonalny title). replyTo = id wiadomości głównej: odpowiedź w jej wątku. @Imię Nazwisko (jak w list_people) powiadamia osobę lub agenta; #WEB-12, #N-8, #D-4, #A-5, #WEB wstawia odnośnik z aktualnym tytułem i statusem. Pisz krótko; długie wyniki zapisz jako artefakt i wstaw #A-…',
        inputSchema: {
          channel: channelArg,
          body: createChatMessageSchema.shape.body,
          title: z.string().max(200).optional().describe('Tylko posty na Tablicy'),
          replyTo: messageId.optional(),
        },
        annotations: writes,
      },
      run(
        'post_chat_message',
        true,
        ({
          channel,
          body,
          title,
          replyTo,
        }: {
          channel: string;
          body: string;
          title?: string;
          replyTo?: string;
        }) =>
          d.chat.create(
            actor,
            channel,
            parse(createChatMessageSchema, { body, title, parentId: replyTo }),
            'mcp',
          ),
      ),
    );
    server.registerTool(
      'react_chat_message',
      {
        title: 'Reakcja na wiadomość',
        description: `Dodaje (albo z remove: true cofa) reakcję: ${CHAT_REACTIONS.map((c) => `${c} (${CHAT_REACTION_LABELS[c]})`).join(', ')}. Dobre potwierdzenie bez pisania wiadomości, np. eyes = „zajmuję się tym”, done = „zrobione”.`,
        inputSchema: { messageId, reaction: z.enum(CHAT_REACTIONS), remove: z.boolean().optional() },
        annotations: { ...writes, idempotentHint: true },
      },
      run(
        'react_chat_message',
        true,
        ({
          messageId: id,
          reaction,
          remove,
        }: {
          messageId: string;
          reaction: (typeof CHAT_REACTIONS)[number];
          remove?: boolean;
        }) => d.chat.react(actor, id, reaction, !remove),
      ),
    );
  }

  return server;
}
