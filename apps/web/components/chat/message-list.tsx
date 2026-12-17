'use client';

import type { ChatChannelDto, ChatMessageDto } from '@ap/shared';
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PendingMessage } from '@/lib/chat';
import { Button } from '../ui';
import { ChatIcons } from './chat-icons';
import { dayKey, dayLabel, MessageItem, PendingItem } from './message';

const GROUP_MS = 5 * 60_000;

export function DayDivider({ iso }: { iso: string }) {
  return (
    <div className="relative my-3 flex items-center px-4 md:px-5">
      <span aria-hidden className="h-px flex-1 bg-line" />
      <span className="mx-3 rounded-full border border-line bg-bg px-2.5 py-0.5 text-xs font-semibold text-sub first-letter:uppercase">
        {dayLabel(iso)}
      </span>
      <span aria-hidden className="h-px flex-1 bg-line" />
    </div>
  );
}

function NewDivider() {
  return (
    <div data-new-divider className="my-2 flex items-center px-4 md:px-5">
      <span aria-hidden className="h-px flex-1 bg-red" />
      <span className="ml-2 text-xs font-bold text-red uppercase">
        Nowe<span className="sr-only"> wiadomości</span>
      </span>
    </div>
  );
}

/**
 * Lista wiadomości kanału: dni, linia „Nowe”, grupowanie kolejnych wiadomości autora, wczytywanie
 * starszych przy przewinięciu w górę (z zachowaniem pozycji) i trzymanie się dołu przy nowych.
 */
export function MessageList({
  channel,
  messages,
  pending,
  meId,
  lastReadAt,
  hasMore,
  loadingOlder,
  loadOlder,
  onOpenThread,
  onRetry,
  onDiscard,
  selectedId,
  empty,
}: {
  channel: ChatChannelDto;
  messages: ChatMessageDto[];
  pending: PendingMessage[];
  meId: string;
  /** Znacznik przeczytania z chwili wejścia do kanału (linia „Nowe” nie skacze po oznaczeniu). */
  lastReadAt: string | null;
  hasMore: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  onOpenThread: (id: string) => void;
  onRetry: (p: PendingMessage) => void;
  onDiscard: (tempId: string) => void;
  selectedId: string | null;
  empty: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const initial = useRef(true);
  const prev = useRef<{ first?: string; last?: string; height: number; top: number }>({ height: 0, top: 0 });
  const [newPill, setNewPill] = useState(false);

  const first = messages[0]?.id;
  const lastPending = pending.at(-1);
  const lastMsg = messages.at(-1);
  const last = lastPending?.tempId ?? lastMsg?.id;
  const lastIsMine = !!lastPending || lastMsg?.author?.id === meId;

  // Pozycja przewinięcia po każdej zmianie listy (przed malowaniem, bez mignięcia).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const p = prev.current;
    if (initial.current) {
      if (first) {
        initial.current = false;
        const target = el.querySelector<HTMLElement>('[data-new-divider]');
        if (target) el.scrollTop = Math.max(0, target.offsetTop - el.clientHeight / 3);
        else el.scrollTop = el.scrollHeight;
      }
    } else if (p.first && first !== p.first && last === p.last) {
      // Doczytane starsze: zostajemy przy tej samej wiadomości.
      el.scrollTop = p.top + (el.scrollHeight - p.height);
    } else if (last !== p.last) {
      if (atBottom.current || lastIsMine) el.scrollTop = el.scrollHeight;
      else setNewPill(true);
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    prev.current = { first, last, height: el.scrollHeight, top: el.scrollTop };
  });

  // Krótka historia bez paska przewijania: dociągamy starsze od razu.
  useEffect(() => {
    const el = scroller.current;
    if (el && hasMore && !loadingOlder && el.scrollHeight <= el.clientHeight + 200) loadOlder();
  }, [hasMore, loadingOlder, loadOlder]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setNewPill(false);
    prev.current = { ...prev.current, height: el.scrollHeight, top: el.scrollTop };
    if (el.scrollTop < 200 && hasMore && !loadingOlder) loadOlder();
  };
  const toBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setNewPill(false);
  };

  let newShown = false;
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="relative h-full overflow-y-auto pb-2 [overflow-anchor:none]"
      >
        {hasMore ? (
          <div className="flex justify-center py-3">
            <Button
              variant="subtle"
              className="h-7 text-[13px] text-sub"
              busy={loadingOlder}
              onClick={loadOlder}
            >
              Wczytaj starsze wiadomości
            </Button>
          </div>
        ) : messages.length ? (
          <p className="px-5 pt-6 pb-2 text-center text-xs text-sub">To początek kanału.</p>
        ) : null}
        <div
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label={`Wiadomości: ${channel.name}`}
        >
          {messages.map((m, i) => {
            const before = messages[i - 1];
            const newDay = !before || dayKey(before.createdAt) !== dayKey(m.createdAt);
            const isNew =
              !newShown &&
              !!lastReadAt &&
              m.createdAt > lastReadAt &&
              !!m.author &&
              m.author.id !== meId &&
              // Linia „Nowe” nie stoi nad pierwszą wczytaną wiadomością, gdy starszych nie znamy.
              (i > 0 || !hasMore);
            if (isNew) newShown = true;
            const grouped =
              !!before &&
              !newDay &&
              !isNew &&
              !!m.author &&
              before.author?.id === m.author.id &&
              !before.deleted &&
              !m.deleted &&
              !before.replyCount &&
              !m.title &&
              new Date(m.createdAt).getTime() - new Date(before.createdAt).getTime() < GROUP_MS;
            return (
              <Fragment key={m.id}>
                {newDay ? <DayDivider iso={m.createdAt} /> : null}
                {isNew ? <NewDivider /> : null}
                <MessageItem
                  m={m}
                  channel={channel}
                  grouped={grouped}
                  highlight={selectedId === m.id}
                  onOpenThread={() => onOpenThread(m.id)}
                />
              </Fragment>
            );
          })}
          {pending.map((p) => (
            <PendingItem
              key={p.tempId}
              p={p}
              onRetry={() => onRetry(p)}
              onDiscard={() => onDiscard(p.tempId)}
            />
          ))}
        </div>
        {!messages.length && !pending.length && !hasMore ? empty : null}
      </div>
      {newPill ? (
        <button
          type="button"
          onClick={toBottom}
          className="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-blue px-3 py-1.5 text-[13px] font-semibold text-on-accent shadow-lg hover:brightness-110"
        >
          Nowe wiadomości {ChatIcons.arrowDown}
        </button>
      ) : null}
    </div>
  );
}
