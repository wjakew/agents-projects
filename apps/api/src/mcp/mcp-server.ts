import {
  type AgentAction,
  type AgentResource,
  ATTACHMENT_OWNERS,
  createCommentSchema,
  createNoteSchema,
  createProjectSchema,
  createTaskSchema,
  eventListQuerySchema,
  FEED_EVENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  markNotificationsSchema,
  noteListQuerySchema,
  PROJECT_STATUSES,
  projectKeySchema,
  searchQuerySchema,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  taskListQuerySchema,
  updateNoteSchema,
  updateProjectSchema,
  updateTaskSchema,
} from '@ap/shared';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import type { AgentsService } from '../agents/agents.service';
import type { UsageService } from '../agents/usage.service';
import type { CommentsService } from '../collab/comments.service';
import type { ProposalsService } from '../collab/proposals.service';
import type { SearchService } from '../collab/search.service';
import type { AgentActor } from '../common/decorators';
import type { EventsService } from '../events/events.service';
import type { AttachmentsService } from '../work/attachments.service';
import type { LabelsService } from '../work/labels.service';
import type { NotesService } from '../work/notes.service';
import type { NotificationsService } from '../work/notifications.service';
import type { ProjectsService } from '../work/projects.service';
import type { TasksService } from '../work/tasks.service';
import type { PrincipalsService } from './principals';

export interface McpDeps {
  agents: AgentsService;
  projects: ProjectsService;
  tasks: TasksService;
  notes: NotesService;
  attachments: AttachmentsService;
  events: EventsService;
  principals: PrincipalsService;
  usage: UsageService;
  comments: CommentsService;
  search: SearchService;
  notifications: NotificationsService;
  labels: LabelsService;
  proposals: ProposalsService;
  /** Licznik zapisów klucza (ten sam co dla REST). true = limit przekroczony. */
  consumeWrite: () => Promise<boolean>;
}

const INSTRUCTIONS = `Agents Project: menedżer projektów (projekty, zadania, notatki, pliki) dla ludzi i agentów.
Zacznij od narzędzia whoami: pokazuje Twoje uprawnienia i zakres projektów. Widzisz tylko narzędzia, do których masz uprawnienia.
Obiekty adresujesz kluczami: projekt WEB, zadanie WEB-12 (albo T-3 bez projektu), notatka N-8.
Statusy zadań: todo (Do zrobienia), in_progress (W toku), in_review (Do przeglądu), done (Gotowe).
Zmiany zrobione przez ludzi pobierasz narzędziem get_changes_since: zapamiętaj next_cursor i podawaj go w kolejnym wywołaniu.
Obiekty spoza Twojego zakresu nie istnieją (błąd 404). Treści piszesz w markdown, bez HTML.
Gdy ktoś napisze do Ciebie @wzmianką w komentarzu, dostaniesz powiadomienie: sprawdzaj list_notifications i oznaczaj przeczytane. Odpowiadaj komentarzem (add_comment).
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

function can(actor: AgentActor, r: AgentResource, a: AgentAction) {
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

/**
 * Serwer MCP dla jednego żądania (tryb bezstanowy) z tożsamością agenta z klucza API.
 * Narzędzia wywołują te same serwisy co REST, więc uprawnienia, zakres i audyt działają identycznie.
 */
export function buildMcpServer(actor: AgentActor, d: McpDeps): McpServer {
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

  server.registerTool(
    'whoami',
    {
      title: 'Kim jestem',
      description: 'Twoja tożsamość, macierz uprawnień i zakres projektów. Wywołaj na początku.',
      annotations: readOnly,
    },
    run('whoami', false, () => d.agents.whoami(actor)),
  );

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

  const readsAny = (['projects', 'tasks', 'notes'] as const).some((r) => can(actor, r, 'read'));
  if (readsAny)
    server.registerTool(
      'get_changes_since',
      {
        title: 'Zmiany od kursora',
        description:
          'Zmiany projektów, zadań, notatek i plików w Twoim zakresie, także zrobione przez ludzi, od najstarszej. ' +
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

  const commentTarget = (k: string) => (/^N-\d+$/.test(k) ? ('note' as const) : ('task' as const));
  const targetKey = key('Klucz zadania albo notatki', 'WEB-12 albo N-8');
  if (can(actor, 'tasks', 'read') || can(actor, 'notes', 'read'))
    server.registerTool(
      'list_comments',
      {
        title: 'Komentarze',
        description: 'Komentarze pod zadaniem albo notatką, od najstarszego.',
        inputSchema: { key: targetKey },
        annotations: readOnly,
      },
      run('list_comments', false, ({ key: k }: { key: string }) =>
        d.comments.list(actor, commentTarget(k), k),
      ),
    );
  if (can(actor, 'tasks', 'update') || can(actor, 'notes', 'update'))
    server.registerTool(
      'add_comment',
      {
        title: 'Dodaj komentarz',
        description:
          'Komentarz w markdown pod zadaniem albo notatką. Wspomnij osobę, pisząc @Imię Nazwisko (dokładnie jak w list_people): dostanie powiadomienie. Komentarze nie przechodzą przez tryb draft.',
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
          'Wyszukiwanie pełnotekstowe w zadaniach (tytuł, opis), notatkach (tytuł, treść) i projektach w Twoim zakresie. Dopasowuje początki słów i literówki w tytułach.',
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

  return server;
}
