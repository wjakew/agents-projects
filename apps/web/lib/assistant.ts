'use client';

import type {
  AssistantBlock,
  AssistantContext,
  AssistantConversationDetailDto,
  AssistantConversationDto,
  AssistantMessageDto,
  AssistantObjectRef,
  AssistantRunDto,
  AssistantRunEvent,
  AssistantStartDto,
  AssistantStatusDto,
  AssistantToolStatus,
} from '@ap/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from './api';

export const assistantKeys = {
  status: ['assistant', 'status'] as const,
  list: (q: string) => ['assistant', 'conversations', q] as const,
  conversation: (id: string) => ['assistant', 'conversation', id] as const,
};

export function useAssistantStatus() {
  return useQuery({
    queryKey: assistantKeys.status,
    queryFn: () => api<AssistantStatusDto>('/assistant'),
    staleTime: 60_000,
  });
}

export function useConversations(q = '') {
  return useQuery({
    queryKey: assistantKeys.list(q),
    queryFn: () =>
      api<AssistantConversationDto[]>(`/assistant/conversations${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  });
}

export function useConversation(id: string | null) {
  return useQuery({
    queryKey: assistantKeys.conversation(id ?? ''),
    queryFn: () => api<AssistantConversationDetailDto>(`/assistant/conversations/${id}`),
    enabled: !!id,
  });
}

function refreshLists(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['assistant', 'conversations'] });
  void qc.invalidateQueries({ queryKey: assistantKeys.status });
}

export function useStartConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { message: string; context?: AssistantContext }) =>
      api<AssistantStartDto>('/assistant/conversations', { body: b }),
    onSuccess: (r) => {
      qc.setQueryData<AssistantConversationDetailDto>(assistantKeys.conversation(r.conversation.id), {
        ...r.conversation,
        messages: [r.message],
        activeRun: r.run,
      });
      refreshLists(qc);
    },
  });
}

export function useSendMessage(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (message: string) =>
      api<AssistantStartDto>(`/assistant/conversations/${id}/messages`, { body: { message } }),
    onSuccess: (r) => {
      qc.setQueryData<AssistantConversationDetailDto>(assistantKeys.conversation(id), (cur) =>
        cur ? { ...cur, messages: [...cur.messages, r.message], activeRun: r.run } : cur,
      );
      refreshLists(qc);
    },
  });
}

export function useRenameConversation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (title: string) =>
      api(`/assistant/conversations/${id}`, { method: 'PATCH', body: { title } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: assistantKeys.conversation(id) });
      refreshLists(qc);
    },
  });
}

export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/assistant/conversations/${id}`, { method: 'DELETE' }),
    onSuccess: () => refreshLists(qc),
  });
}

export function useConfirm(conversationId: string, runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { callId: string; approve: boolean }) =>
      api<AssistantRunDto>(`/assistant/runs/${runId}/confirm`, { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: assistantKeys.conversation(conversationId) }),
  });
}

export function useCancelRun(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      api<AssistantRunDto>(`/assistant/runs/${runId}/cancel`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: assistantKeys.conversation(conversationId) }),
  });
}

/** Krok w trakcie pracy (z SSE), zanim wiadomość agenta zapisze się w rozmowie. */
export interface LiveStep {
  callId: string;
  tool: string;
  label: string;
  write: boolean;
  status: AssistantToolStatus;
  summary?: string;
  object?: AssistantObjectRef | null;
}

export interface LiveRun {
  text: string;
  steps: LiveStep[];
  connected: boolean;
}

/**
 * Postęp przebiegu na żywo (SSE): tekst odpowiedzi rośnie, kroki narzędzi pojawiają się od razu.
 * Po run.finished odświeża rozmowę z serwera. EventSource sam wznawia połączenie z Last-Event-ID.
 */
export function useRunStream(conversationId: string, run: AssistantRunDto | null): LiveRun | null {
  const qc = useQueryClient();
  const [live, setLive] = useState<LiveRun | null>(null);
  const active = run && (run.status === 'queued' || run.status === 'running') ? run.id : null;
  const done = useRef(false);
  useEffect(() => {
    if (!active) {
      setLive(null);
      return;
    }
    done.current = false;
    setLive({ text: '', steps: [], connected: false });
    const es = new EventSource(`/api/v1/assistant/runs/${active}/stream`);
    const on = <T extends AssistantRunEvent['type']>(
      type: T,
      fn: (e: Extract<AssistantRunEvent, { type: T }>) => void,
    ) => es.addEventListener(type, (m) => fn(JSON.parse((m as MessageEvent<string>).data)));
    es.onopen = () => setLive((l) => (l ? { ...l, connected: true } : l));
    on('text.delta', (e) => setLive((l) => (l ? { ...l, text: l.text + e.text } : l)));
    on('tool.started', (e) =>
      setLive((l) =>
        l
          ? {
              ...l,
              // Tekst przed krokiem to zapowiedź („Sprawdzam…”); nowa część odpowiedzi zaczyna się od zera.
              text: '',
              steps: [
                ...l.steps,
                { callId: e.callId, tool: e.tool, label: e.label, write: e.write, status: 'running' },
              ],
            }
          : l,
      ),
    );
    on('tool.finished', (e) =>
      setLive((l) =>
        l
          ? {
              ...l,
              steps: l.steps.map((s) =>
                s.callId === e.callId ? { ...s, status: e.status, summary: e.summary, object: e.object } : s,
              ),
            }
          : l,
      ),
    );
    on('run.finished', (e) => {
      done.current = true;
      es.close();
      qc.setQueryData<AssistantConversationDetailDto>(assistantKeys.conversation(conversationId), (cur) => {
        if (!cur) return cur;
        const msgs: AssistantMessageDto[] = e.message
          ? [...cur.messages.filter((m) => m.id !== e.message!.id), e.message]
          : cur.messages;
        return {
          ...cur,
          messages: msgs,
          activeRun: e.run.status === 'awaiting_confirmation' ? e.run : null,
          lastRunStatus: e.run.status,
        };
      });
      void qc.invalidateQueries({ queryKey: assistantKeys.conversation(conversationId) });
      refreshLists(qc);
      // Agent mógł zmienić zadania, notatki i projekty: odśwież widoki pracy.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'assistant' });
    });
    es.onerror = () => {
      if (done.current) return;
      setLive((l) => (l ? { ...l, connected: false } : l));
      // Strumień zamknięty przez serwer bez run.finished (np. wygasł): stan z bazy.
      if (es.readyState === EventSource.CLOSED)
        void qc.invalidateQueries({ queryKey: assistantKeys.conversation(conversationId) });
    };
    return () => es.close();
  }, [active, conversationId, qc]);
  return live;
}

export function blockText(blocks: AssistantBlock[]): string {
  return blocks
    .filter((b): b is Extract<AssistantBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('\n\n');
}
