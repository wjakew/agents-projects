'use client';

import { CHAT_LIMITS, type ChatChannelDto, type ChatMessageDto } from '@ap/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flattenPages, useChatSend, useMessages, usePinned, useReplies } from '@/lib/chat';
import { Button, cx, Input, Spinner } from '../ui';
import { PersonAvatar, useCanWrite, useMe } from '../work';
import { ChannelSettingsDialog } from './channel-dialogs';
import { ChatIcons } from './chat-icons';
import { ChatInput } from './chat-input';
import { Composer, useDraft } from './composer';
import { HeaderButton } from './conversation';
import {
  AuthorMeta,
  EditForm,
  MessageActions,
  MessageItem,
  PendingItem,
  Reactions,
  Tombstone,
} from './message';
import { ChatBody } from './message-body';
import { useMarkChannelRead } from './use-mark-read';

type Send = ReturnType<typeof useChatSend>;

/** Nowy post: opcjonalny tytuł i treść; Ctrl/⌘+Enter publikuje. */
function WallComposer({ slug, send }: { slug: string; send: Send['send'] }) {
  const me = useMe();
  const [body, setBody] = useDraft(slug, null);
  const [title, setTitle] = useState('');
  const ok = body.trim().length > 0 && body.length <= CHAT_LIMITS.body && title.length <= CHAT_LIMITS.title;
  const publish = () => {
    if (!ok) return;
    send(body.trim(), { title });
    setBody('');
    setTitle('');
  };
  return (
    <section aria-label="Nowy post" className="rounded-lg border border-line bg-bg p-4">
      <div className="flex gap-3">
        <PersonAvatar p={{ id: me.id, name: me.name, avatarColor: me.avatarColor, kind: 'user' }} size={36} />
        <div className="min-w-0 flex-1">
          <Input
            aria-label="Tytuł posta (opcjonalnie)"
            placeholder="Tytuł (opcjonalnie)"
            value={title}
            maxLength={CHAT_LIMITS.title}
            onChange={(e) => setTitle(e.target.value)}
            className="mb-2 h-9 border border-line text-sm font-semibold"
          />
          <ChatInput
            label="Treść posta"
            placeholder="Co słychać? @ wspomina osobę lub agenta, # wstawia projekt, zadanie, notatkę…"
            value={body}
            onChange={setBody}
            onSubmit={publish}
            submitOn="mod"
            minRows={3}
            maxLength={CHAT_LIMITS.body}
          />
          <div className="mt-2 flex items-center gap-2">
            <span className="flex-1 text-[11px] text-sub max-md:hidden">
              Ctrl/⌘+Enter publikuje · Markdown
            </span>
            <Button variant="primary" disabled={!ok} onClick={publish} className="max-md:flex-1">
              Opublikuj
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Odpowiedzi pod postem: dwie ostatnie, reszta po rozwinięciu; pole odpowiedzi w miejscu. */
function WallReplies({ m, channel, send }: { m: ChatMessageDto; channel: ChatChannelDto; send: Send }) {
  const canWrite = useCanWrite();
  const list = useReplies(m.id, m.replyCount > 0);
  const [all, setAll] = useState(false);
  const items = list.data ?? [];
  const shown = all ? items : items.slice(-2);
  const hidden = items.length - shown.length;
  const mine = send.pending.filter((p) => p.parentId === m.id);
  if (!m.replyCount && !mine.length && (!canWrite || m.deleted)) return null;
  return (
    <div className="rounded-b-lg border-t border-line bg-side py-1">
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mx-4 my-1 cursor-pointer text-[13px] font-medium text-blue hover:underline md:mx-5"
        >
          Pokaż wcześniejsze odpowiedzi ({hidden})
        </button>
      ) : null}
      {m.replyCount > 0 && list.isPending ? (
        <p className="flex items-center gap-2 px-5 py-2 text-[13px] text-sub">
          <Spinner /> Ładowanie odpowiedzi…
        </p>
      ) : null}
      {shown.map((r) => (
        <MessageItem key={r.id} m={r} channel={channel} />
      ))}
      {mine.map((p) => (
        <PendingItem
          key={p.tempId}
          p={p}
          onRetry={() => send.retry(p)}
          onDiscard={() => send.discard(p.tempId)}
        />
      ))}
      {canWrite && !m.deleted ? (
        <Composer
          slug={channel.slug}
          parentId={m.id}
          onSend={(body) => send.send(body, { parentId: m.id })}
          label={`Odpowiedź na post ${m.author?.name ?? ''}`.trim()}
          placeholder="Odpowiedz…"
          hint={false}
          className="px-4 pt-1 pb-2 md:px-5 [&_textarea]:py-1.5"
        />
      ) : null}
    </div>
  );
}

function PostCard({
  m,
  channel,
  send,
  onOpenThread,
  highlight,
}: {
  m: ChatMessageDto;
  channel: ChatChannelDto;
  send: Send;
  onOpenThread: () => void;
  highlight?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <article
      id={`msg-${m.id}`}
      aria-label={m.title ?? `Post: ${m.author?.name ?? 'Usunięty użytkownik'}`}
      className={cx('group relative rounded-lg border bg-bg', highlight ? 'border-blue' : 'border-line')}
    >
      {m.pinned ? (
        <div className="flex items-center gap-1.5 rounded-t-lg border-b border-line bg-amberbg px-4 py-1.5 text-xs font-semibold text-amber [&_svg]:size-3.5">
          {ChatIcons.pin}
          Przypięte{m.pinned.by ? ` przez ${m.pinned.by.name}` : ''}
        </div>
      ) : null}
      <div className="flex gap-3 p-4">
        <PersonAvatar p={m.author} size={36} />
        <div className="min-w-0 flex-1 text-sm">
          <AuthorMeta m={m} withDate className="mb-1" />
          {editing ? (
            <EditForm m={m} withTitle onDone={() => setEditing(false)} />
          ) : m.deleted ? (
            <Tombstone />
          ) : (
            <>
              {m.title ? <h2 className="mb-1 text-base leading-snug font-semibold">{m.title}</h2> : null}
              <ChatBody m={m} />
            </>
          )}
          <Reactions m={m} />
        </div>
      </div>
      {editing ? null : (
        <MessageActions
          m={m}
          channel={channel}
          onReply={onOpenThread}
          onEdit={() => setEditing(true)}
          className="absolute top-2 right-3"
        />
      )}
      <WallReplies m={m} channel={channel} send={send} />
    </article>
  );
}

/** Tablica: posty od najnowszych, przypięte na górze, dalsze wczytywane przy przewijaniu. */
export function Wall({
  channel,
  threadId,
  openThread,
  onShowList,
}: {
  channel: ChatChannelDto;
  threadId: string | null;
  openThread: (id: string) => void;
  onShowList: () => void;
}) {
  const canWrite = useCanWrite();
  const q = useMessages(channel.slug);
  const pinned = usePinned(channel.slug);
  const send = useChatSend(channel.slug);
  const [settings, setSettings] = useState(false);
  const messages = useMemo(() => flattenPages(q.data), [q.data]);
  const pinnedIds = new Set((pinned.data ?? []).map((m) => m.id));
  const posts = [...messages].reverse().filter((m) => !pinnedIds.has(m.id));
  const topPending = send.pending.filter((p) => !p.parentId).reverse();

  useMarkChannelRead(channel.slug, messages.at(-1)?.id, channel.unread);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  const loadOlder = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && loadOlder(), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadOlder]);

  return (
    <section aria-labelledby="chat-wall-title" className="flex min-h-0 min-w-0 flex-1 flex-col bg-side">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-4 pt-4 pb-10">
          <header className="mb-4 flex items-start gap-2">
            <button
              type="button"
              onClick={onShowList}
              aria-label="Pokaż kanały"
              className="-ml-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-md text-sub hover:bg-hover md:hidden"
            >
              {ChatIcons.back}
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-sub max-md:hidden">Czat</p>
              <h1 id="chat-wall-title" className="text-xl leading-tight font-semibold">
                Tablica
              </h1>
              <p className="text-[13px] text-sub">
                {channel.topic || 'Ogłoszenia i posty dla wszystkich: ludzi i agentów.'}
              </p>
            </div>
            {channel.canManage ? (
              <HeaderButton label="Ustawienia Tablicy" onClick={() => setSettings(true)}>
                {ChatIcons.settings}
              </HeaderButton>
            ) : null}
          </header>
          <div className="flex flex-col gap-3">
            {canWrite ? <WallComposer slug={channel.slug} send={send.send} /> : null}
            {topPending.map((p) => (
              <div key={p.tempId} className="rounded-lg border border-dashed border-line bg-bg py-2">
                <PendingItem p={p} onRetry={() => send.retry(p)} onDiscard={() => send.discard(p.tempId)} />
              </div>
            ))}
            {q.isPending ? (
              <p className="flex items-center justify-center gap-2 py-10 text-sm text-sub">
                <Spinner /> Ładowanie postów…
              </p>
            ) : q.error ? (
              <p role="alert" className="py-6 text-sm text-red">
                {q.error.message}
              </p>
            ) : (
              <div
                role="feed"
                aria-busy={isFetchingNextPage}
                aria-label="Posty na Tablicy"
                className="flex flex-col gap-3"
              >
                {(pinned.data ?? []).map((m) => (
                  <PostCard
                    key={`pin-${m.id}`}
                    m={messages.find((x) => x.id === m.id) ?? m}
                    channel={channel}
                    send={send}
                    onOpenThread={() => openThread(m.id)}
                    highlight={threadId === m.id}
                  />
                ))}
                {posts.map((m) => (
                  <PostCard
                    key={m.id}
                    m={m}
                    channel={channel}
                    send={send}
                    onOpenThread={() => openThread(m.id)}
                    highlight={threadId === m.id}
                  />
                ))}
                {!posts.length && !pinned.data?.length && !topPending.length ? (
                  <div className="rounded-lg border border-dashed border-line px-6 py-12 text-center">
                    <h2 className="mb-1 font-semibold">Na Tablicy nic jeszcze nie ma</h2>
                    <p className="text-sm text-sub">
                      {canWrite
                        ? 'Napisz pierwszy post: @ wspomina osobę lub agenta, # wstawia projekt, zadanie, notatkę, diagram albo artefakt.'
                        : 'Gdy ktoś coś opublikuje, zobaczysz to tutaj.'}
                    </p>
                  </div>
                ) : null}
              </div>
            )}
            <div ref={sentinel} aria-hidden className="h-px" />
            {isFetchingNextPage ? (
              <p className="flex items-center justify-center gap-2 py-4 text-sm text-sub">
                <Spinner /> Wczytywanie starszych postów…
              </p>
            ) : hasNextPage ? (
              <Button variant="subtle" className="mx-auto text-sub" onClick={loadOlder}>
                Wczytaj starsze posty
              </Button>
            ) : posts.length > 5 ? (
              <p className="py-4 text-center text-xs text-sub">To wszystkie posty.</p>
            ) : null}
          </div>
        </div>
      </div>
      {channel.canManage ? (
        <ChannelSettingsDialog channel={channel} open={settings} onOpenChange={setSettings} />
      ) : null}
    </section>
  );
}
