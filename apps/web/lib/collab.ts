'use client';

import type {
  ChangeRequestDto,
  CommentDto,
  LabelWithCountDto,
  NotificationPageDto,
  RevertResultDto,
  RevisionDto,
  RevisionObject,
  SavedFilterDto,
  SearchResultDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { invalidateWork } from './queries';

export type CommentTarget = { type: 'task' | 'note' | 'diagram' | 'project'; key: string };
const PLURAL = { task: 'tasks', note: 'notes', diagram: 'diagrams', project: 'projects' } as const;
const targetPath = (t: CommentTarget) => `/${PLURAL[t.type]}/${t.key}`;

// ---------- Komentarze ----------

export const useComments = (t: CommentTarget) =>
  useQuery({
    queryKey: ['comments', t.type, t.key],
    queryFn: () => api<CommentDto[]>(`${targetPath(t)}/comments`),
  });

export function useCommentMutations(t: CommentTarget) {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ['comments', t.type, t.key] });
    qc.invalidateQueries({ queryKey: [t.type] });
    qc.invalidateQueries({ queryKey: [PLURAL[t.type]] });
  };
  return {
    create: useMutation({
      mutationFn: (body: string) => api<CommentDto>(`${targetPath(t)}/comments`, { body: { body } }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, body }: { id: string; body: string }) =>
        api<CommentDto>(`/comments/${id}`, { method: 'PATCH', body: { body } }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/comments/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

// ---------- Powiadomienia ----------

export const useNotifications = () =>
  useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<NotificationPageDto>('/notifications?limit=30'),
    refetchInterval: 60_000,
  });

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { ids?: string[]; all?: boolean }) =>
      api<{ unread: number }>('/notifications/read', { body: b }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

// ---------- Wyszukiwanie, etykiety, filtry ----------

export const useSearch = (q: string) =>
  useQuery({
    queryKey: ['search', q],
    queryFn: () => api<SearchResultDto[]>(`/search?q=${encodeURIComponent(q)}&limit=12`),
    enabled: q.trim().length > 0,
    placeholderData: (prev) => prev,
    staleTime: 5_000,
  });

export const useLabels = () =>
  useQuery({
    queryKey: ['labels'],
    queryFn: () => api<LabelWithCountDto[]>('/labels'),
    staleTime: 30_000,
  });

export const useSavedFilters = () =>
  useQuery({ queryKey: ['saved-filters'], queryFn: () => api<SavedFilterDto[]>('/saved-filters') });

export function useSavedFilterMutations() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['saved-filters'] });
  return {
    create: useMutation({
      mutationFn: (b: { name: string; query: Record<string, string> }) =>
        api<SavedFilterDto>('/saved-filters', { body: b }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/saved-filters/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

// ---------- Historia wersji ----------

const revPath = (type: RevisionObject, key: string) =>
  `/${type === 'task' ? 'tasks' : type === 'note' ? 'notes' : type === 'diagram' ? 'diagrams' : 'projects'}/${key}/revisions`;

export const useRevisions = (type: RevisionObject, key: string, enabled: boolean) =>
  useQuery({
    queryKey: ['revisions', type, key],
    queryFn: () => api<RevisionDto[]>(revPath(type, key)),
    enabled,
  });

export function useRestoreRevision(type: RevisionObject, key: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api(`${revPath(type, key)}/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      invalidateWork(qc);
      qc.invalidateQueries({ queryKey: ['revisions', type, key] });
    },
  });
}

// ---------- Propozycje agentów i cofanie ----------

export const useProposals = (status: string) =>
  useQuery({
    queryKey: ['proposals', status],
    queryFn: () => api<ChangeRequestDto[]>(`/proposals?status=${status}`),
  });

export const useProposalCount = () =>
  useQuery({
    queryKey: ['proposals', 'count'],
    queryFn: () => api<{ pending: number }>('/proposals/count'),
    refetchInterval: 60_000,
  });

export function useDecideProposal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, accept, reason }: { id: string; accept: boolean; reason?: string }) =>
      api<ChangeRequestDto>(`/proposals/${id}/${accept ? 'accept' : 'reject'}`, {
        body: accept ? {} : { reason: reason || undefined },
      }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['proposals'] });
      qc.invalidateQueries({ queryKey: ['agents'] });
      invalidateWork(qc);
    },
  });
}

export function useRevertEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (seq: number) => api<RevertResultDto>(`/events/${seq}/revert`, { method: 'POST' }),
    onSuccess: () => {
      invalidateWork(qc);
      qc.invalidateQueries({ queryKey: ['events'] });
    },
  });
}
