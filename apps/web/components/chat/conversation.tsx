'use client';

import type { ChatChannelDto, ChatMessageDto } from '@ap/shared';
import * as P from '@radix-ui/react-popover';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { flattenPages, useChatSend, useMessages, usePinned } from '@/lib/chat';
import { cx, Spinner } from '../ui';
import { PersonAvatar, useMe } from '../work';
import { ChannelSettingsDialog } from './channel-dialogs';
import { ChatIcons } from './chat-icons';
import { Composer } from './composer';
import { fmtTime } from './message';
import { MessageList } from './message-list';
import { useMarkChannelRead } from './use-mark-read';

/** Skrót treści do list (przypięte): bez znaczników markdown. */
export const excerpt = (m: ChatMessageDto, n = 140) => {
  const t =
    (m.title ? `${m.title}: ` : '') +
    m.body
      .replace(/[`*_>#~[\]()]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function HeaderButton({
  label,
  onClick,
  pressed,
  disabled,
  children,
}: {
  label: string;
  onClick?: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[3px] px-2 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50 max-md:h-10',
        pressed ? 'bg-bluebg text-blue' : 'text-sub hover:bg-hover hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

/** Przypięte wiadomości kanału w okienku; wybór otwiera wątek wiadomości. */
export function PinnedPopover({ slug, onOpen }: { slug: string; onOpen: (id: string) => void }) {
  const pinned = usePinned(slug);
  const [open, setOpen] = useState(false);
  const n = pinned.data?.length ?? 0;
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild>
        <button
          type="button"
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[3px] px-2 text-[13px] font-medium text-sub hover:bg-hover hover:text-ink data-[state=open]:bg-bluebg data-[state=open]:text-blue max-md:h-10"
        >
          {ChatIcons.pin}
          <span className="max-sm:sr-only">Przypięte</span> ({n})
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="ap-pop z-[60] max-h-[min(420px,var(--radix-popover-content-available-height))] w-[min(380px,calc(100vw-16px))] overflow-y-auto rounded-lg border border-line bg-bg py-1 shadow-[0_12px_32px_-8px_rgba(9,30,66,.35)] outline-none"
        >
          <h3 className="px-3 pt-1.5 pb-1 text-xs font-semibold text-sub">Przypięte wiadomości</h3>
          {pinned.isPending ? (
            <p className="flex items-center gap-2 px-3 py-2 text-sm text-sub">
              <Spinner /> Ładowanie…
            </p>
          ) : !n ? (
            <p className="px-3 py-2 text-sm text-sub">
              Nic nie jest przypięte. Twórca kanału i administrator mogą przypinać ważne wiadomości.
            </p>
          ) : (
            <ul>
              {pinned.data!.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpen(m.id);
                    }}
                    className="flex w-full cursor-pointer gap-2.5 px-3 py-2 text-left hover:bg-hover"
                  >
                    <PersonAvatar p={m.author} size={24} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-[13px]">
                        <span className="truncate font-semibold">
                          {m.author?.name ?? 'Usunięty użytkownik'}
                        </span>
                        <span className="text-xs text-sub">{fmtTime(m.createdAt)}</span>
                      </span>
                      <span className="line-clamp-2 text-[13px] text-sub">{excerpt(m)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

/** Kanał rozmowy: nagłówek, lista wiadomości i pole nowej wiadomości. */
export function Conversation({
  channel,
  threadId,
  openThread,
  closeThread,
  onShowList,
}: {
  channel: ChatChannelDto;
  threadId: string | null;
  openThread: (id: string) => void;
  closeThread: () => void;
  onShowList: () => void;
}) {
  const me = useMe();
  const q = useMessages(channel.slug);
  const messages = useMemo(() => flattenPages(q.data), [q.data]);
  const { pending, send, retry, discard } = useChatSend(channel.slug);
  const top = pending.filter((p) => !p.parentId);
  const [settings, setSettings] = useState(false);

  // Znacznik przeczytania z chwili wejścia: linia „Nowe” zostaje na miejscu do zmiany kanału.
  const [lastReadAt, setLastReadAt] = useState<string | null | undefined>(undefined);
  const firstPage = q.data?.pages[0];
  useEffect(() => {
    if (lastReadAt === undefined && firstPage) setLastReadAt(firstPage.lastReadAt);
  }, [lastReadAt, firstPage]);

  useMarkChannelRead(channel.slug, messages.at(-1)?.id, channel.unread);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  const loadOlder = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const withReplies = messages.filter((m) => m.replyCount > 0);
  const toggleThread = () => {
    if (threadId) closeThread();
    else if (withReplies.length) openThread(withReplies.at(-1)!.id);
  };

  return (
    <section aria-labelledby="chat-channel-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 items-start gap-2 border-b border-line px-4 py-2.5 md:px-5">
        <button
          type="button"
          onClick={onShowList}
          aria-label="Pokaż kanały"
          className="-ml-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-md text-sub hover:bg-hover md:hidden"
        >
          {ChatIcons.back}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-sub max-md:hidden">
            <Link href="/chat" className="hover:text-blue hover:underline">
              Czat
            </Link>
          </p>
          <h1 id="chat-channel-title" className="truncate text-lg leading-tight font-semibold">
            <span className="text-sub">#</span>
            {channel.name}
          </h1>
          {channel.topic ? <p className="truncate text-[13px] text-sub">{channel.topic}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 pt-1">
          <PinnedPopover slug={channel.slug} onOpen={openThread} />
          <HeaderButton
            label={threadId ? 'Zamknij wątek' : 'Otwórz ostatni wątek'}
            pressed={!!threadId}
            disabled={!threadId && !withReplies.length}
            onClick={toggleThread}
          >
            {ChatIcons.thread}
          </HeaderButton>
          {channel.canManage ? (
            <HeaderButton label="Ustawienia kanału" onClick={() => setSettings(true)}>
              {ChatIcons.settings}
            </HeaderButton>
          ) : null}
        </div>
      </header>
      {q.isPending ? (
        <p className="flex flex-1 items-center justify-center gap-2 text-sm text-sub">
          <Spinner /> Ładowanie wiadomości…
        </p>
      ) : q.error ? (
        <p role="alert" className="flex-1 px-5 py-6 text-sm text-red">
          {q.error.message}
        </p>
      ) : (
        <MessageList
          channel={channel}
          messages={messages}
          pending={top}
          meId={me.id}
          lastReadAt={lastReadAt ?? null}
          hasMore={!!hasNextPage}
          loadingOlder={isFetchingNextPage}
          loadOlder={loadOlder}
          onOpenThread={openThread}
          onRetry={retry}
          onDiscard={discard}
          selectedId={threadId}
          empty={
            <div className="mx-auto max-w-md px-6 py-16 text-center">
              <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-bluebg text-blue [&_svg]:size-6">
                {ChatIcons.hash}
              </span>
              <h2 className="mb-1 font-semibold">#{channel.name}</h2>
              <p className="text-sm text-sub">
                Zacznij rozmowę: @ wspomina osobę lub agenta, # wstawia projekt, zadanie, notatkę, diagram
                albo artefakt.
              </p>
            </div>
          }
        />
      )}
      <Composer
        key={channel.slug}
        slug={channel.slug}
        onSend={(body) => send(body)}
        label={`Wiadomość do #${channel.name}`}
        placeholder={`Napisz do #${channel.name}…`}
        className="shrink-0 px-4 pt-1 pb-3 md:px-5"
      />
      {channel.canManage ? (
        <ChannelSettingsDialog channel={channel} open={settings} onOpenChange={setSettings} />
      ) : null}
    </section>
  );
}
