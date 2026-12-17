'use client';

import type { ChatChannelDto, ChatMessageDto } from '@ap/shared';
import { useEffect, useRef } from 'react';
import { ApiError } from '@/lib/api';
import { useChatMessage, useChatSend, useReplies } from '@/lib/chat';
import { Icons } from '../icons';
import { Spinner } from '../ui';
import { Composer } from './composer';
import { MessageItem, PendingItem, replies } from './message';

/**
 * Panel wątku po prawej (na telefonie na całą szerokość): wiadomość główna, odpowiedzi i pole odpowiedzi.
 * Esc zamyka panel (gdy nie jest otwarta lista podpowiedzi).
 */
export function ThreadPanel({
  channel,
  rootId,
  fallback,
  onClose,
}: {
  channel: ChatChannelDto;
  rootId: string;
  /** Wiadomość z listy kanału, pokazywana zanim przyjdzie świeża z serwera. */
  fallback?: ChatMessageDto;
  onClose: () => void;
}) {
  const root = useChatMessage(rootId);
  const list = useReplies(rootId);
  const { pending, send, retry, discard } = useChatSend(channel.slug);
  const scroller = useRef<HTMLDivElement>(null);
  const m = root.data ?? fallback;
  const count = list.data?.length ?? m?.replyCount ?? 0;
  const mine = pending.filter((p) => p.parentId === rootId);

  // Nowa odpowiedź (moja lub cudza): przewijamy na dół wątku.
  const lastId = mine.at(-1)?.tempId ?? list.data?.at(-1)?.id;
  useEffect(() => {
    if (!lastId) return;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  const gone = root.error instanceof ApiError && (root.error.status === 404 || root.error.status === 403);
  return (
    <aside
      aria-label="Wątek"
      onKeyDown={(e) => {
        // Zdarzenia z portali (okienko reakcji) też tu docierają przez drzewo Reacta: tylko z panelu.
        if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) {
          e.preventDefault();
          onClose();
        }
      }}
      className="absolute inset-0 z-20 flex min-h-0 flex-col bg-bg md:left-auto md:w-[360px] md:border-l md:border-line md:shadow-xl xl:static xl:z-auto xl:shrink-0 xl:shadow-none"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <h2 className="flex-1 truncate font-semibold">
          Wątek{' '}
          <span className="font-normal text-sub">
            · {channel.kind === 'wall' ? 'Tablica' : `#${channel.name}`}
          </span>
        </h2>
        <button
          type="button"
          aria-label="Zamknij wątek"
          title="Zamknij wątek (Esc)"
          onClick={onClose}
          className="grid size-8 cursor-pointer place-items-center rounded-md text-sub hover:bg-hover hover:text-ink max-md:size-10"
        >
          {Icons.close}
        </button>
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto py-2">
        {m ? (
          <>
            {m.title ? <h3 className="px-4 pt-1 text-base font-semibold md:px-5">{m.title}</h3> : null}
            <MessageItem m={m} channel={channel} />
            <div className="my-2 flex items-center gap-2 px-4 text-xs text-sub md:px-5">
              <span>{count ? replies(count) : 'Brak odpowiedzi'}</span>
              <span aria-hidden className="h-px flex-1 bg-line" />
            </div>
            {list.isPending ? (
              <p className="flex items-center gap-2 px-5 py-2 text-sm text-sub">
                <Spinner /> Ładowanie odpowiedzi…
              </p>
            ) : list.error ? (
              <p className="px-5 py-2 text-sm text-red">{list.error.message}</p>
            ) : (
              <div role="log" aria-live="polite" aria-label="Odpowiedzi w wątku">
                {list.data.map((r) => (
                  <MessageItem key={r.id} m={r} channel={channel} />
                ))}
                {mine.map((p) => (
                  <PendingItem
                    key={p.tempId}
                    p={p}
                    onRetry={() => retry(p)}
                    onDiscard={() => discard(p.tempId)}
                  />
                ))}
              </div>
            )}
          </>
        ) : gone ? (
          <p className="px-5 py-4 text-sm text-sub">Ta wiadomość nie istnieje albo została usunięta.</p>
        ) : root.error ? (
          <p className="px-5 py-4 text-sm text-red">{root.error.message}</p>
        ) : (
          <p className="flex items-center gap-2 px-5 py-4 text-sm text-sub">
            <Spinner /> Ładowanie wątku…
          </p>
        )}
      </div>
      {m && !m.deleted ? (
        <Composer
          key={rootId}
          slug={channel.slug}
          parentId={rootId}
          onSend={(body) => send(body, { parentId: rootId })}
          label="Odpowiedź w wątku"
          placeholder="Odpowiedz w wątku…"
          autoFocus
          hint={false}
          className="shrink-0 border-t border-line p-3"
        />
      ) : null}
    </aside>
  );
}
