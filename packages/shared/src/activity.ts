import { z } from 'zod';
import type { EventDto } from './agents';
import type { AgentMode, ChangeRequestDto, NotificationDto } from './collab';
import type { TaskDto } from './domain';

/*
 * Skrzynka agenta (GET /me/activity, MCP my_activity): wszystko, co czeka na agenta i co zmieniło się
 * przy jego obiektach od ostatniego kursora, w jednym wywołaniu, z podpowiedzią następnych kroków.
 */

export const ACTIVITY_SECTIONS = [
  'mentions',
  'notifications',
  'tasks',
  'reviews',
  'changes',
  'proposals',
] as const;
export type ActivitySection = (typeof ACTIVITY_SECTIONS)[number];

export const agentActivityQuerySchema = z.object({
  /** Kursor z poprzedniej odpowiedzi (nextCursor): zmiany nowsze niż to zdarzenie. */
  after: z.coerce.number().int().min(0, 'Nieprawidłowy kursor').optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit to co najmniej 1')
    .max(100, 'Limit to najwyżej 100')
    .default(50),
  /** Sekcje do zwrócenia, po przecinku (domyślnie wszystkie). */
  include: z
    .union([z.string().max(200), z.array(z.string()).max(ACTIVITY_SECTIONS.length)])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const parts = (Array.isArray(v) ? v : v.split(',')).map((x) => x.trim()).filter(Boolean);
      const bad = parts.filter((x) => !(ACTIVITY_SECTIONS as readonly string[]).includes(x));
      if (bad.length) {
        ctx.addIssue({
          code: 'custom',
          message: `Nieznane sekcje: ${bad.join(', ')}. Dostępne: ${ACTIVITY_SECTIONS.join(', ')}`,
        });
        return z.NEVER;
      }
      return parts.length ? (parts as ActivitySection[]) : undefined;
    }),
});
export type AgentActivityQuery = z.infer<typeof agentActivityQuerySchema>;

export type ActivityActionKind =
  | 'reply_mention'
  | 'reply_comment'
  | 'overdue_task'
  | 'start_task'
  | 'review_task'
  | 'proposal_rejected'
  | 'mark_read';

export interface ActivityActionDto {
  kind: ActivityActionKind;
  objectType: string | null;
  objectKey: string | null;
  /** Krótki opis po polsku: co i dlaczego. */
  title: string;
  /** Jak to zrobić (wywołanie REST; w MCP odpowiednie narzędzie). */
  call: string;
  /** Powiadomienie, które ta akcja obsługuje (do oznaczenia jako przeczytane). */
  notificationId: string | null;
}

export interface ActivityTaskDto extends TaskDto {
  overdue: boolean;
}

export interface AgentActivityDto {
  me: { id: string; name: string; kind: 'user' | 'agent'; mode: AgentMode | null };
  /** Kursor z zapytania (null: pierwsze wywołanie, zmiany z ostatniej doby). */
  cursor: number | null;
  /** Podaj jako ?after= w kolejnym wywołaniu. */
  nextCursor: number;
  summary: {
    unreadNotifications: number;
    unreadMentions: number;
    assignedOpen: number;
    overdue: number;
    inReview: number;
    pendingProposals: number;
    decidedProposals: number;
    relatedChanges: number;
  };
  /** Nieprzeczytane @wzmianki. */
  mentions: NotificationDto[];
  /** Pozostałe nieprzeczytane powiadomienia (przypisania, komentarze, decyzje). */
  notifications: NotificationDto[];
  /** Otwarte zadania przypisane do Ciebie. */
  tasks: ActivityTaskDto[];
  /** Zadania „Do przeglądu”, które utworzyłeś (albo w projektach, które prowadzisz). */
  reviews: TaskDto[];
  /** Cudze zmiany przy Twoich obiektach i komentarze, w których Cię wspomniano, od kursora. */
  changes: EventDto[];
  /** Twoje propozycje (tryb draft): oczekujące i rozpatrzone od kursora. */
  proposals: { pending: ChangeRequestDto[]; decided: ChangeRequestDto[] };
  nextActions: ActivityActionDto[];
}

const COMMENT_PATH: Record<string, string> = { task: 'tasks', note: 'notes', diagram: 'diagrams' };
const MAX_ACTIONS = 20;

/** Gdzie odpowiedzieć na powiadomienie: komentarz pod obiektem albo jego odczyt. */
function replyCall(n: NotificationDto, canComment: boolean): string {
  const path = COMMENT_PATH[n.objectType];
  if (path && n.objectKey && canComment)
    return `POST /api/v1/${path}/${n.objectKey}/comments {"body":"…"}, potem POST /api/v1/notifications/read {"ids":["${n.id}"]}`;
  if (path && n.objectKey)
    return `GET /api/v1/${path}/${n.objectKey}/comments (brak prawa komentowania: zgłoś to człowiekowi), potem POST /api/v1/notifications/read {"ids":["${n.id}"]}`;
  return `POST /api/v1/notifications/read {"ids":["${n.id}"]}`;
}

/**
 * Następne kroki agenta na podstawie skrzynki, od najpilniejszych: wzmianki, zadania po terminie,
 * komentarze, odrzucone propozycje, zadania do rozpoczęcia, przeglądy, porządek w powiadomieniach.
 */
export function activityNextActions(
  a: Pick<AgentActivityDto, 'mentions' | 'notifications' | 'tasks' | 'reviews' | 'proposals'>,
  can: { updateTasks: boolean; comment: (objectType: string) => boolean },
): ActivityActionDto[] {
  const out: ActivityActionDto[] = [];
  const handled = new Set<string>();
  for (const n of a.mentions) {
    handled.add(n.id);
    out.push({
      kind: 'reply_mention',
      objectType: n.objectType,
      objectKey: n.objectKey,
      title: `${n.actor?.name ?? 'Ktoś'} wspomniał(a) o Tobie przy ${n.objectKey ?? n.title}: odpowiedz`,
      call: replyCall(n, can.comment(n.objectType)),
      notificationId: n.id,
    });
  }
  for (const t of a.tasks.filter((x) => x.overdue))
    out.push({
      kind: 'overdue_task',
      objectType: 'task',
      objectKey: t.key,
      title: `Zadanie ${t.key} „${t.title}” jest po terminie (${t.dueDate}): dokończ je albo napisz, co blokuje`,
      call: can.updateTasks
        ? `PATCH /api/v1/tasks/${t.key} {"status":"…"} albo POST /api/v1/tasks/${t.key}/comments`
        : `POST /api/v1/tasks/${t.key}/comments`,
      notificationId: null,
    });
  for (const n of a.notifications.filter((x) => x.type === 'comment')) {
    handled.add(n.id);
    out.push({
      kind: 'reply_comment',
      objectType: n.objectType,
      objectKey: n.objectKey,
      title: `${n.actor?.name ?? 'Ktoś'} skomentował(a) ${n.objectKey ?? n.title}: przeczytaj i odpowiedz, jeśli to pytanie do Ciebie`,
      call: replyCall(n, can.comment(n.objectType)),
      notificationId: n.id,
    });
  }
  for (const p of a.proposals.decided.filter((x) => x.status === 'rejected' || x.status === 'failed'))
    out.push({
      kind: 'proposal_rejected',
      objectType: p.objectType,
      objectKey: p.objectKey,
      title: `Propozycja „${p.summary}” ${p.status === 'rejected' ? 'odrzucona' : 'nie została zastosowana'}${p.reason ? `: ${p.reason}` : ''}. Nie ponawiaj jej bez zmian`,
      call: `GET /api/v1/proposals/${p.id}`,
      notificationId: null,
    });
  for (const t of a.tasks.filter((x) => x.status === 'todo' && !x.overdue))
    out.push({
      kind: 'start_task',
      objectType: 'task',
      objectKey: t.key,
      title: `Zadanie ${t.key} „${t.title}” czeka na Ciebie`,
      call: can.updateTasks
        ? `PATCH /api/v1/tasks/${t.key} {"status":"in_progress"} i komentarz z planem`
        : `GET /api/v1/tasks/${t.key}, potem komentarz z planem`,
      notificationId: null,
    });
  for (const t of a.reviews)
    out.push({
      kind: 'review_task',
      objectType: 'task',
      objectKey: t.key,
      title: `Zadanie ${t.key} „${t.title}” czeka na przegląd`,
      call: `GET /api/v1/tasks/${t.key}, potem POST /api/v1/tasks/${t.key}/comments z uwagami`,
      notificationId: null,
    });
  const rest = a.notifications.filter((n) => !handled.has(n.id));
  if (rest.length)
    out.push({
      kind: 'mark_read',
      objectType: null,
      objectKey: null,
      title: `${rest.length} innych nieprzeczytanych powiadomień (przypisania, decyzje): przejrzyj i oznacz jako przeczytane`,
      call: `POST /api/v1/notifications/read {"ids":[${rest.map((n) => `"${n.id}"`).join(',')}]}`,
      notificationId: null,
    });
  return out.slice(0, MAX_ACTIONS);
}
