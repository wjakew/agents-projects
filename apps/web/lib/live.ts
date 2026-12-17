'use client';

import type { EventDto } from '@ap/shared';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

export type LiveState = 'connecting' | 'live' | 'offline';

/** Jakie zapytania odświeżyć po zmianie danego typu obiektu. */
const AFFECTS: Record<string, string[]> = {
  task: ['tasks', 'task', 'projects', 'project', 'trash'],
  note: ['notes', 'note', 'projects', 'project', 'trash'],
  diagram: ['diagrams', 'diagram', 'trash'],
  artifact: ['artifacts', 'artifact', 'trash', 'agents'],
  project: ['projects', 'project', 'tasks', 'notes', 'trash'],
  attachment: ['task', 'note', 'project-files', 'projects', 'project', 'trash'],
};

/**
 * Zmiany na żywo przez Server-Sent Events: zdarzenie z serwera unieważnia zapytania React Query,
 * więc tablica, szuflada zadania i listy odświeżają się same. Własne zmiany pomijamy (odświeża je mutacja).
 * EventSource sam wznawia połączenie i wysyła Last-Event-ID, więc nic nie ginie przy krótkiej przerwie.
 */
export function useLiveUpdates(meId: string): LiveState {
  const qc = useQueryClient();
  const [state, setState] = useState<LiveState>('connecting');
  useEffect(() => {
    const es = new EventSource('/api/v1/stream');
    const pending = new Set<string>();
    let timer: number | undefined;
    const flush = () => {
      timer = undefined;
      invalidate(qc, [...pending]);
      pending.clear();
    };
    es.addEventListener('ready', () => setState('live'));
    es.addEventListener('change', (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as EventDto;
      // Czat: wiadomości przychodzą często, więc odświeżamy tylko zapytania czatu (także po własnych
      // zmianach z innej karty lub z telefonu) i powiadomienia (wzmianki).
      if (e.objectType === 'chat_message' || e.objectType === 'chat_channel') {
        pending.add('chat');
        if (e.type === 'chat_message.created' || e.type === 'chat_message.updated')
          pending.add('notifications');
        timer ??= window.setTimeout(flush, 150);
        return;
      }
      pending.add('events');
      // Pulpit zbiera wszystko naraz: terminy, propozycje, wzmianki i zmiany innych.
      pending.add('dashboard');
      if (e.actor?.kind === 'agent') pending.add('agents');
      if (e.actor?.id !== meId) for (const k of AFFECTS[e.objectType] ?? []) pending.add(k);
      if (e.type.startsWith('comment.')) pending.add('comments');
      if (e.type.startsWith('proposal.')) pending.add('proposals');
      if (e.objectType === 'task') pending.add('labels');
      // Wzmianki, przypisania i propozycje mogą tworzyć powiadomienia dla mnie.
      if (/^(comment\.|task\.assigned|task\.created|proposal\.)/.test(e.type)) pending.add('notifications');
      pending.add('revisions');
      // Seria zmian (np. przeniesienie kilku kart) = jedno odświeżenie.
      timer ??= window.setTimeout(flush, 150);
    });
    es.addEventListener('reset', () => invalidate(qc, null));
    es.onerror = () => setState(es.readyState === EventSource.CLOSED ? 'offline' : 'connecting');
    es.onopen = () => setState('live');
    return () => {
      window.clearTimeout(timer);
      es.close();
    };
  }, [qc, meId]);
  return state;
}

function invalidate(qc: QueryClient, keys: string[] | null) {
  if (!keys) {
    qc.invalidateQueries();
    return;
  }
  for (const k of keys) qc.invalidateQueries({ queryKey: [k] });
}
