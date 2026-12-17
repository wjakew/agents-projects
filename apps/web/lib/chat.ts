'use client';

import type {
  ArtifactListItemDto,
  ChatChannelDto,
  ChatMessageDto,
  ChatMessagePageDto,
  ChatReaction,
  ChatUnreadDto,
  CreateChatChannelInput,
  SearchResultDto,
  UpdateChatChannelInput,
} from '@ap/shared';
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { ApiError, api } from './api';

/* Czat i Tablica: wszystkie klucze zapytań zaczynają się od 'chat', więc zdarzenie na żywo odświeża całość. */

export const chatKeys = {
  all: ['chat'] as const,
  channels: ['chat', 'channels'] as const,
  channel: (slug: string) => ['chat', 'channel', slug] as const,
  messages: (slug: string) => ['chat', 'messages', slug] as const,
  message: (id: string) => ['chat', 'message', id] as const,
  replies: (id: string) => ['chat', 'replies', id] as const,
  pinned: (slug: string) => ['chat', 'pinned', slug] as const,
  unread: ['chat', 'unread'] as const,
  refs: (q: string) => ['chat', 'refs', q] as const,
};

type Pages = InfiniteData<ChatMessagePageDto, string | undefined>;

const enc = encodeURIComponent;
const notFound = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 403);

export const useChannels = () =>
  useQuery({ queryKey: chatKeys.channels, queryFn: () => api<ChatChannelDto[]>('/chat/channels') });

export const useChannel = (slug: string) =>
  useQuery({
    queryKey: chatKeys.channel(slug),
    queryFn: () => api<ChatChannelDto>(`/chat/channels/${enc(slug)}`),
    retry: (n, e) => !notFound(e) && n < 1,
  });

/** Licznik w panelu bocznym: co minutę i po każdym zdarzeniu czatu na żywo. */
export const useChatUnread = () =>
  useQuery({
    queryKey: chatKeys.unread,
    queryFn: () => api<ChatUnreadDto>('/chat/unread'),
    refetchInterval: 60_000,
    staleTime: 10_000,
  });

const pageUrl = (slug: string, q: { before?: string; limit?: number }) => {
  const p = new URLSearchParams({ limit: String(q.limit ?? 50) });
  if (q.before) p.set('before', q.before);
  return `/chat/channels/${enc(slug)}/messages?${p}`;
};

/**
 * Wiadomości kanału stronami od najnowszych: strona 0 to najnowsze, kolejne są starsze (kursor before).
 * Przy odświeżeniu strona 0 dociąga tyle, żeby dalej stykać się ze stroną 1 (najstarsza wiadomość strony 0
 * jest kursorem strony 1), więc nowe wiadomości nie zostawiają dziury w środku historii.
 */
export function useMessages(slug: string) {
  const qc = useQueryClient();
  return useInfiniteQuery({
    queryKey: chatKeys.messages(slug),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      if (pageParam) return api<ChatMessagePageDto>(pageUrl(slug, { before: pageParam }));
      const prev = qc.getQueryData<Pages>(chatKeys.messages(slug));
      const anchor = prev?.pageParams[1] as string | undefined;
      let page = await api<ChatMessagePageDto>(pageUrl(slug, {}));
      if (!anchor) return page;
      // Identyfikatory UUIDv7 rosną z czasem, więc porównanie tekstowe porządkuje je chronologicznie.
      for (let i = 0; i < 10 && page.hasMore && page.items.length && page.items[0]!.id > anchor; i++) {
        const older = await api<ChatMessagePageDto>(pageUrl(slug, { before: page.items[0]!.id, limit: 100 }));
        page = { ...page, items: [...older.items, ...page.items], hasMore: older.hasMore };
      }
      return { ...page, items: page.items.filter((m) => m.id >= anchor) };
    },
    getNextPageParam: (last) => (last.hasMore && last.items.length ? last.items[0]!.id : undefined),
    retry: (n, e) => !notFound(e) && n < 1,
  });
}

/** Wszystkie wczytane wiadomości od najstarszej, bez powtórzeń (nowsza strona wygrywa). */
export function flattenPages(data: InfiniteData<ChatMessagePageDto, unknown> | undefined): ChatMessageDto[] {
  if (!data) return [];
  const byId = new Map<string, ChatMessageDto>();
  for (let i = data.pages.length - 1; i >= 0; i--) for (const m of data.pages[i]!.items) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const useChatMessage = (id: string | null) =>
  useQuery({
    queryKey: chatKeys.message(id ?? ''),
    queryFn: () => api<ChatMessageDto>(`/chat/messages/${enc(id!)}`),
    enabled: !!id,
    retry: (n, e) => !notFound(e) && n < 1,
  });

export const useReplies = (id: string | null, enabled = true) =>
  useQuery({
    queryKey: chatKeys.replies(id ?? ''),
    queryFn: () => api<ChatMessageDto[]>(`/chat/messages/${enc(id!)}/replies`),
    enabled: !!id && enabled,
  });

export const usePinned = (slug: string) =>
  useQuery({
    queryKey: chatKeys.pinned(slug),
    queryFn: () => api<ChatMessageDto[]>(`/chat/channels/${enc(slug)}/pinned`),
  });

/** Podpowiedzi „#”: wyszukiwarka (zadania, projekty, notatki, diagramy) i artefakty. */
export type RefSuggestion = {
  type: 'task' | 'project' | 'note' | 'diagram' | 'artifact';
  key: string;
  title: string;
  subtitle: string;
};
export const useRefSuggestions = (q: string) =>
  useQuery({
    queryKey: chatKeys.refs(q),
    enabled: q.trim().length > 0,
    placeholderData: (prev) => prev,
    staleTime: 10_000,
    queryFn: async (): Promise<RefSuggestion[]> => {
      const [found, artifacts] = await Promise.all([
        api<SearchResultDto[]>(`/search?q=${enc(q)}&limit=12`).catch(() => []),
        api<ArtifactListItemDto[]>(`/artifacts?q=${enc(q)}`).catch(() => []),
      ]);
      return [
        ...found.map((r) => ({ type: r.type, key: r.key, title: r.title, subtitle: r.subtitle })),
        ...artifacts.slice(0, 5).map((a) => ({
          type: 'artifact' as const,
          key: a.key,
          title: a.title,
          subtitle: a.project ? a.project.name : '',
        })),
      ];
    },
  });

// ---------- Zapis w pamięci podręcznej ----------

/** Wstawia lub podmienia wiadomość we wszystkich miejscach, gdzie może być widoczna. */
export function upsertMessage(qc: QueryClient, m: ChatMessageDto) {
  qc.setQueryData(chatKeys.message(m.id), m);
  if (m.parentId) {
    qc.setQueryData<ChatMessageDto[]>(chatKeys.replies(m.parentId), (list) => {
      if (!list) return list;
      return list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m];
    });
    return;
  }
  qc.setQueryData<Pages>(chatKeys.messages(m.channel.slug), (data) => {
    if (!data) return data;
    const exists = data.pages.some((p) => p.items.some((x) => x.id === m.id));
    const pages = data.pages.map((p, i) => {
      if (exists) return { ...p, items: p.items.map((x) => (x.id === m.id ? m : x)) };
      return i === 0 ? { ...p, items: [...p.items, m] } : p;
    });
    return { ...data, pages };
  });
}

function removeMessage(qc: QueryClient, m: { id: string; parentId: string | null; slug: string }) {
  qc.removeQueries({ queryKey: chatKeys.message(m.id), exact: true });
  if (m.parentId) {
    qc.setQueryData<ChatMessageDto[]>(chatKeys.replies(m.parentId), (l) => l?.filter((x) => x.id !== m.id));
    return;
  }
  qc.setQueryData<Pages>(chatKeys.messages(m.slug), (data) =>
    data
      ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((x) => x.id !== m.id) })) }
      : data,
  );
}

const refreshChat = (qc: QueryClient) => qc.invalidateQueries({ queryKey: chatKeys.all });

// ---------- Mutacje ----------

export function useCreateChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: CreateChatChannelInput) => api<ChatChannelDto>('/chat/channels', { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.channels }),
  });
}

export function useUpdateChannel(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: UpdateChatChannelInput) =>
      api<ChatChannelDto>(`/chat/channels/${enc(slug)}`, { method: 'PATCH', body: b }),
    onSuccess: (c) => {
      qc.setQueryData(chatKeys.channel(slug), c);
      qc.invalidateQueries({ queryKey: chatKeys.channels });
    },
  });
}

/** Działania na wiadomości: edycja, usunięcie, reakcja, przypięcie. Odpowiedź serwera trafia od razu do cache. */
export function useMessageActions() {
  const qc = useQueryClient();
  const after = (m: ChatMessageDto) => {
    upsertMessage(qc, m);
    refreshChat(qc);
  };
  const edit = useMutation({
    mutationFn: ({ id, ...b }: { id: string; body: string; title?: string | null }) =>
      api<ChatMessageDto>(`/chat/messages/${enc(id)}`, { method: 'PATCH', body: b }),
    onSuccess: after,
  });
  const remove = useMutation({
    mutationFn: (m: ChatMessageDto) => api(`/chat/messages/${enc(m.id)}`, { method: 'DELETE' }),
    onSuccess: (_r, m) => {
      // Wiadomość z odpowiedziami zostaje jako „usunięta”; resztę zdejmujemy od razu, serwer potwierdzi.
      if (m.replyCount > 0 && !m.parentId) upsertMessage(qc, { ...m, deleted: true, body: '', title: null });
      else removeMessage(qc, { id: m.id, parentId: m.parentId, slug: m.channel.slug });
      refreshChat(qc);
    },
  });
  const react = useMutation({
    mutationFn: ({ id, code, on }: { id: string; code: ChatReaction; on: boolean }) =>
      api<ChatMessageDto>(`/chat/messages/${enc(id)}/reactions/${code}`, { method: on ? 'PUT' : 'DELETE' }),
    onSuccess: after,
  });
  const pin = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      api<ChatMessageDto>(`/chat/messages/${enc(id)}/pin`, { method: on ? 'PUT' : 'DELETE' }),
    onSuccess: after,
  });
  return { edit, remove, react, pin };
}

/** Znacznik przeczytania kanału; potem odświeżamy liczniki. */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ slug, messageId }: { slug: string; messageId?: string }) =>
      api<ChatUnreadDto>(`/chat/channels/${enc(slug)}/read`, { body: messageId ? { messageId } : {} }),
    onSuccess: (u) => {
      qc.setQueryData(chatKeys.unread, u);
      qc.invalidateQueries({ queryKey: chatKeys.unread });
      qc.invalidateQueries({ queryKey: chatKeys.channels });
    },
  });
}

// ---------- Wysyłanie z optymistycznym podglądem ----------

export type PendingMessage = {
  tempId: string;
  parentId: string | null;
  body: string;
  title: string | null;
  createdAt: string;
  status: 'sending' | 'error';
  error?: string;
};

/**
 * Wysyłanie wiadomości: zanim serwer odpowie, wiadomość jest widoczna jako „Wysyłanie…”.
 * Po błędzie zostaje z opcjami „Ponów” i „Usuń”, więc treść nie ginie.
 */
export function useChatSend(slug: string) {
  const qc = useQueryClient();
  const [pending, setPending] = useState<PendingMessage[]>([]);

  const run = useCallback(
    async (p: PendingMessage) => {
      setPending((l) =>
        l.some((x) => x.tempId === p.tempId)
          ? l.map((x) => (x.tempId === p.tempId ? { ...p, status: 'sending', error: undefined } : x))
          : [...l, p],
      );
      try {
        const m = await api<ChatMessageDto>(`/chat/channels/${enc(slug)}/messages`, {
          body: {
            body: p.body,
            ...(p.title ? { title: p.title } : {}),
            ...(p.parentId ? { parentId: p.parentId } : {}),
          },
        });
        upsertMessage(qc, m);
        if (m.parentId) qc.invalidateQueries({ queryKey: chatKeys.message(m.parentId) });
        setPending((l) => l.filter((x) => x.tempId !== p.tempId));
        qc.invalidateQueries({ queryKey: chatKeys.messages(slug) });
        qc.invalidateQueries({ queryKey: chatKeys.channels });
        return m;
      } catch (e) {
        const error = e instanceof Error ? e.message : 'Nie wysłano.';
        setPending((l) => l.map((x) => (x.tempId === p.tempId ? { ...x, status: 'error', error } : x)));
        return null;
      }
    },
    [qc, slug],
  );

  const send = useCallback(
    (body: string, opts: { parentId?: string | null; title?: string | null } = {}) =>
      run({
        tempId: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        parentId: opts.parentId ?? null,
        body,
        title: opts.title?.trim() || null,
        createdAt: new Date().toISOString(),
        status: 'sending',
      }),
    [run],
  );
  const retry = useCallback((p: PendingMessage) => run(p), [run]);
  const discard = useCallback(
    (tempId: string) => setPending((l) => l.filter((x) => x.tempId !== tempId)),
    [],
  );
  return { pending, send, retry, discard };
}
