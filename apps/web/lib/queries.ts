'use client';

import type {
  AttachmentDto,
  CreateNoteInput,
  CreateProjectInput,
  CreateTaskInput,
  NoteDto,
  NoteListItemDto,
  PrincipalRef,
  ProjectDto,
  TaskDetailDto,
  TaskDto,
  TrashItemDto,
  UpdateNoteInput,
  UpdateProjectInput,
  UpdateTaskInput,
} from '@ap/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from './api';

export type TaskFilters = {
  project?: string;
  assignee?: string;
  status?: string;
  label?: string;
  due?: string;
  q?: string;
};

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const keys = {
  projects: ['projects'] as const,
  project: (k: string) => ['project', k] as const,
  projectFiles: (k: string) => ['project-files', k] as const,
  tasks: (f: TaskFilters) => ['tasks', f] as const,
  task: (k: string) => ['task', k] as const,
  notes: (f: { project?: string; q?: string }) => ['notes', f] as const,
  note: (k: string) => ['note', k] as const,
  principals: ['principals'] as const,
  trash: ['trash'] as const,
};

/** Po każdej zmianie zadań odświeżamy listy, licznik projektu i kosz. */
export function invalidateWork(qc: QueryClient) {
  for (const k of [
    'tasks',
    'task',
    'projects',
    'project',
    'notes',
    'note',
    'diagrams',
    'diagram',
    'trash',
    'project-files',
    'labels',
    'revisions',
    'dashboard',
  ])
    qc.invalidateQueries({ queryKey: [k] });
}

export const useProjects = () =>
  useQuery({ queryKey: keys.projects, queryFn: () => api<ProjectDto[]>('/projects') });
export const useProject = (k: string) =>
  useQuery({
    queryKey: keys.project(k),
    queryFn: () => api<ProjectDto>(`/projects/${k}`),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
  });
export const useProjectFiles = (k: string) =>
  useQuery({
    queryKey: keys.projectFiles(k),
    queryFn: () => api<AttachmentDto[]>(`/projects/${k}/attachments`),
  });
export const useTasks = (f: TaskFilters, enabled = true) =>
  useQuery({ queryKey: keys.tasks(f), queryFn: () => api<TaskDto[]>(`/tasks${qs(f)}`), enabled });
export const useTask = (k: string | null) =>
  useQuery({
    queryKey: keys.task(k ?? ''),
    queryFn: () => api<TaskDetailDto>(`/tasks/${k}`),
    enabled: !!k,
    retry: false,
  });
export const useNotes = (f: { project?: string; q?: string }) =>
  useQuery({ queryKey: keys.notes(f), queryFn: () => api<NoteListItemDto[]>(`/notes${qs(f)}`) });
export const useNote = (k: string | null) =>
  useQuery({
    queryKey: keys.note(k ?? ''),
    queryFn: () => api<NoteDto>(`/notes/${k}`),
    enabled: !!k,
    retry: false,
  });
export const usePrincipals = () =>
  useQuery({
    queryKey: keys.principals,
    queryFn: () => api<PrincipalRef[]>('/principals'),
    staleTime: 60_000,
  });
export const useTrash = () =>
  useQuery({ queryKey: keys.trash, queryFn: () => api<TrashItemDto[]>('/trash') });

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Partial<CreateProjectInput> & { key: string; name: string }) =>
      api<ProjectDto>('/projects', { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.projects }),
  });
}
export function useUpdateProject(k: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: UpdateProjectInput) => api<ProjectDto>(`/projects/${k}`, { method: 'PATCH', body: b }),
    onSuccess: (p) => {
      qc.setQueryData(keys.project(k), p);
      qc.invalidateQueries({ queryKey: keys.projects });
    },
  });
}
export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Partial<CreateTaskInput> & { title: string }) =>
      api<TaskDetailDto>('/tasks', { body: b }),
    onSuccess: () => invalidateWork(qc),
  });
}
export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...b }: UpdateTaskInput & { key: string }) =>
      api<TaskDetailDto>(`/tasks/${key}`, { method: 'PATCH', body: b }),
    onSuccess: (t) => {
      qc.setQueryData(keys.task(t.key), t);
      invalidateWork(qc);
    },
  });
}
export function useCreateNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Partial<CreateNoteInput> & { title: string }) => api<NoteDto>('/notes', { body: b }),
    onSuccess: () => invalidateWork(qc),
  });
}
export function useUpdateNote(k: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: UpdateNoteInput) => api<NoteDto>(`/notes/${k}`, { method: 'PATCH', body: b }),
    onSuccess: (n) => {
      qc.setQueryData(keys.note(k), n);
      qc.invalidateQueries({ queryKey: ['notes'] });
    },
  });
}
export function useDelete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => api(path, { method: 'DELETE' }),
    onSuccess: () => invalidateWork(qc),
  });
}
export function useRestore() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (i: { type: string; id: string }) =>
      api(`/trash/${i.type}/${i.id}/restore`, { method: 'POST' }),
    onSuccess: () => invalidateWork(qc),
  });
}

/** Upload przez multipart; fetch ustawia boundary sam. */
export async function uploadFile(
  ownerType: 'project' | 'task' | 'note',
  ownerKey: string,
  file: File,
): Promise<AttachmentDto> {
  const fd = new FormData();
  fd.append('ownerType', ownerType);
  fd.append('ownerKey', ownerKey);
  fd.append('file', file);
  const res = await fetch('/api/v1/attachments', { method: 'POST', body: fd, credentials: 'same-origin' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.detail ?? data?.title ?? 'Nie udało się wysłać pliku');
  return data;
}
