import { z } from 'zod';
import { type LabelDto, labelNameSchema } from './collab';

// ---------- Słowniki ----------

export const TASK_STATUSES = ['todo', 'in_progress', 'in_review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'Do zrobienia',
  in_progress: 'W toku',
  in_review: 'Do przeglądu',
  done: 'Gotowe',
};
export const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Niski',
  medium: 'Średni',
  high: 'Wysoki',
};
export const DUE_FILTERS = ['overdue', 'week', 'none'] as const;
export const DUE_FILTER_LABELS: Record<(typeof DUE_FILTERS)[number], string> = {
  overdue: 'Po terminie',
  week: 'W ciągu 7 dni',
  none: 'Bez terminu',
};
export const PROJECT_STATUSES = ['active', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const ATTACHMENT_OWNERS = ['project', 'task', 'note'] as const;
export type AttachmentOwner = (typeof ATTACHMENT_OWNERS)[number];

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const TRASH_RETENTION_DAYS = 30;
/** Obrazy wyświetlane inline. SVG celowo poza listą (może zawierać skrypty). */
export const INLINE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

// ---------- Schematy wejścia ----------

const uuid = z.uuid({ error: 'Nieprawidłowy identyfikator' });
const md = (max: number) => z.string().max(max, `Tekst może mieć najwyżej ${max} znaków`);
const title = (max: number) =>
  z
    .string({ error: 'Podaj tytuł' })
    .trim()
    .min(1, 'Podaj tytuł')
    .max(max, `Tytuł może mieć najwyżej ${max} znaków`);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data w formacie RRRR-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Nieprawidłowa data');

export const projectKeySchema = z
  .string({ error: 'Podaj klucz projektu' })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Klucz: 2–10 znaków, litery A–Z i cyfry, na początku litera');

const taskKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,9}$/, 'Nieprawidłowy klucz zadania');
const labelsSchema = z
  .array(labelNameSchema)
  .max(10, 'Najwyżej 10 etykiet')
  .transform((a) => [...new Map(a.map((x) => [x.toLowerCase(), x])).values()]);

const nonEmpty = <T extends object>(v: T) => Object.values(v).some((x) => x !== undefined);

export const createProjectSchema = z.object({
  key: projectKeySchema,
  name: title(100),
  description: md(50_000).default(''),
  leadId: uuid.nullable().optional(),
  memberIds: z.array(uuid).max(200).optional(),
});
export const updateProjectSchema = z
  .object({
    name: title(100).optional(),
    description: md(50_000).optional(),
    leadId: uuid.nullable().optional(),
    status: z.enum(PROJECT_STATUSES).optional(),
    memberIds: z.array(uuid).max(200).optional(),
  })
  .refine(nonEmpty, { error: 'Brak zmian do zapisania' });

export const createTaskSchema = z.object({
  title: title(300),
  description: md(50_000).default(''),
  projectKey: projectKeySchema.nullable().optional(),
  status: z.enum(TASK_STATUSES).default('todo'),
  priority: z.enum(TASK_PRIORITIES).default('medium'),
  assigneeId: uuid.nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  /** Nazwy etykiet; brakujące etykiety powstają automatycznie. */
  labels: labelsSchema.optional(),
  /** Zadanie nadrzędne: podzadanie trafia do tego samego projektu. */
  parentKey: taskKeySchema.nullable().optional(),
});
export const updateTaskSchema = z
  .object({
    title: title(300).optional(),
    description: md(50_000).optional(),
    status: z.enum(TASK_STATUSES).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    assigneeId: uuid.nullable().optional(),
    dueDate: isoDate.nullable().optional(),
    position: z.number().finite().optional(),
    labels: labelsSchema.optional(),
    parentKey: taskKeySchema.nullable().optional(),
  })
  .refine(nonEmpty, { error: 'Brak zmian do zapisania' });
export const taskListQuerySchema = z.object({
  /** Klucz projektu albo "none" (zadania bez projektu). */
  project: z.string().trim().max(10).optional(),
  /** UUID osoby, "me" albo "none" (nieprzypisane). */
  assignee: z.string().trim().max(40).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  q: z.string().trim().max(200).optional(),
  /** Nazwa etykiety. */
  label: z.string().trim().max(30).optional(),
  /** Termin: po terminie, w ciągu 7 dni albo bez terminu. */
  due: z.enum(DUE_FILTERS, { error: 'Nieprawidłowy filtr terminu' }).optional(),
  /** Zadanie nadrzędne: tylko jego podzadania. */
  parent: taskKeySchema.optional(),
});

export const createNoteSchema = z.object({
  title: title(200),
  body: md(200_000).default(''),
  projectKey: projectKeySchema.nullable().optional(),
  pinned: z.boolean().default(false),
});
export const updateNoteSchema = z
  .object({
    title: title(200).optional(),
    body: md(200_000).optional(),
    pinned: z.boolean().optional(),
    /** Przeniesienie do projektu (null: notatka bez projektu). Klucz notatki się nie zmienia. */
    projectKey: projectKeySchema.nullable().optional(),
  })
  .refine(nonEmpty, { error: 'Brak zmian do zapisania' });
export const noteListQuerySchema = z.object({
  project: z.string().trim().max(10).optional(),
  q: z.string().trim().max(200).optional(),
});

export const uploadAttachmentSchema = z.object({
  ownerType: z.enum(ATTACHMENT_OWNERS),
  /** Klucz właściciela: WEB, WEB-12, T-3, N-8. */
  ownerKey: z.string().trim().min(2).max(24),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type NoteListQuery = z.infer<typeof noteListQuerySchema>;

// ---------- DTO ----------

export interface PrincipalRef {
  id: string;
  name: string;
  avatarColor: string;
  kind: 'user' | 'agent';
}
export interface ProjectRef {
  key: string;
  name: string;
}
export interface ProjectDto {
  id: string;
  key: string;
  name: string;
  description: string;
  status: ProjectStatus;
  lead: PrincipalRef | null;
  members: PrincipalRef[];
  stats: { tasks: number; done: number; notes: number; files: number };
  createdAt: string;
  updatedAt: string;
}
export interface AttachmentDto {
  id: string;
  fileName: string;
  mime: string;
  size: number;
  isImage: boolean;
  url: string;
  uploadedBy: PrincipalRef | null;
  createdAt: string;
}
export interface TaskDto {
  id: string;
  key: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: PrincipalRef | null;
  project: ProjectRef | null;
  dueDate: string | null;
  position: number;
  createdBy: PrincipalRef | null;
  createdAt: string;
  updatedAt: string;
  attachmentCount: number;
  labels: LabelDto[];
  parent: { key: string; title: string } | null;
  /** Podzadania: wszystkie i ukończone. */
  subtasks: { total: number; done: number };
  comments: number;
}
export interface TaskDetailDto extends TaskDto {
  description: string;
  subtaskList: TaskDto[];
  /** Oczekujące propozycje agentów dotyczące tego zadania. */
  pendingProposals: number;
  /** Lider projektu: może usuwać zadania w projekcie. */
  projectLeadId: string | null;
  updatedBy: PrincipalRef | null;
  attachments: AttachmentDto[];
}
export interface NoteDto {
  id: string;
  key: string;
  title: string;
  body: string;
  pinned: boolean;
  project: ProjectRef | null;
  createdBy: PrincipalRef | null;
  updatedBy: PrincipalRef | null;
  createdAt: string;
  updatedAt: string;
  attachments: AttachmentDto[];
  comments: number;
  pendingProposals: number;
}
export interface NoteListItemDto {
  id: string;
  key: string;
  title: string;
  excerpt: string;
  pinned: boolean;
  project: ProjectRef | null;
  updatedBy: PrincipalRef | null;
  updatedAt: string;
}
export type TrashType = 'project' | 'task' | 'note' | 'diagram' | 'artifact' | 'attachment';
export interface TrashItemDto {
  type: TrashType;
  id: string;
  key: string | null;
  title: string;
  deletedAt: string;
  deletedBy: PrincipalRef | null;
  purgeAt: string;
}

/** Pozycja między sąsiadami na tablicy (ułamkowa). */
export function positionBetween(before: number | null | undefined, after: number | null | undefined): number {
  if (before == null && after == null) return 1024;
  if (before == null) return (after as number) - 1024;
  if (after == null) return before + 1024;
  return (before + after) / 2;
}
