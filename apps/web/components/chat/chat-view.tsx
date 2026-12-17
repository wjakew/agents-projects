'use client';

import { CHAT_DEFAULT_CHANNEL } from '@ap/shared';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/lib/api';
import { flattenPages, useChannel, useChannels, useMessages } from '@/lib/chat';
import { cx, Spinner } from '../ui';
import { ChannelSidebar } from './channel-sidebar';
import { Conversation } from './conversation';
import { ThreadPanel } from './thread-panel';
import { Wall } from './wall';

/**
 * Czat i Tablica na pełną wysokość obszaru treści: lista kanałów, rozmowa albo Tablica i opcjonalny
 * panel wątku (?m=<id wiadomości>). Przewija się tylko lista wiadomości. Na telefonie lista kanałów
 * i wątek zasłaniają rozmowę.
 */
export function ChatView({ slug }: { slug: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const threadId = params.get('m');
  const channels = useChannels();
  const listed = channels.data?.find((c) => c.slug === slug);
  const channelQ = useChannel(slug);
  const channel = channelQ.data ?? listed;
  const [showList, setShowList] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: po zmianie kanału chowamy listę na telefonie
  useEffect(() => setShowList(false), [slug]);

  const setThread = useCallback(
    (id: string | null) => {
      const p = new URLSearchParams(params.toString());
      if (id) p.set('m', id);
      else p.delete('m');
      const s = p.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  const openThread = useCallback((id: string) => setThread(id), [setThread]);
  const closeThread = useCallback(() => setThread(null), [setThread]);

  // Wiadomość z listy kanału jako podgląd wątku, zanim przyjdzie z serwera (ten sam cache, bez zapytania).
  const messages = useMessages(slug);
  const fallback = useMemo(
    () => (threadId ? flattenPages(messages.data).find((m) => m.id === threadId) : undefined),
    [messages.data, threadId],
  );

  const missing = channelQ.error instanceof ApiError && [403, 404].includes(channelQ.error.status);

  return (
    <div className="relative -mx-4 -mt-5 -mb-10 flex h-[calc(100%+3.75rem)] min-h-[420px] overflow-hidden md:-mx-6">
      <ChannelSidebar
        channels={channels.data ?? []}
        loading={channels.isPending}
        error={channels.error?.message ?? null}
        activeSlug={slug}
        onNavigate={() => setShowList(false)}
        className={cx(
          'w-[248px] shrink-0',
          showList ? 'max-md:absolute max-md:inset-0 max-md:z-30 max-md:w-full' : 'max-md:hidden',
        )}
      />
      {channel ? (
        <>
          {channel.kind === 'wall' ? (
            <Wall
              key={channel.slug}
              channel={channel}
              threadId={threadId}
              openThread={openThread}
              onShowList={() => setShowList(true)}
            />
          ) : (
            <Conversation
              key={channel.slug}
              channel={channel}
              threadId={threadId}
              openThread={openThread}
              closeThread={closeThread}
              onShowList={() => setShowList(true)}
            />
          )}
          {threadId ? (
            <ThreadPanel
              key={threadId}
              channel={channel}
              rootId={threadId}
              fallback={fallback}
              onClose={closeThread}
            />
          ) : null}
        </>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          {missing ? (
            <>
              <h1 className="text-lg font-semibold">Nie ma takiego kanału</h1>
              <p className="text-sm text-sub">Kanał mógł zostać zarchiwizowany albo ma inny adres.</p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowList(true)}
                  className="cursor-pointer text-sm font-medium text-blue hover:underline md:hidden"
                >
                  Pokaż kanały
                </button>
                <Link
                  href={`/chat/${CHAT_DEFAULT_CHANNEL}`}
                  className="text-sm font-medium text-blue hover:underline"
                >
                  Przejdź do #{CHAT_DEFAULT_CHANNEL}
                </Link>
              </div>
            </>
          ) : channelQ.error ? (
            <p role="alert" className="text-sm text-red">
              {channelQ.error.message}
            </p>
          ) : (
            <p className="flex items-center gap-2 text-sm text-sub">
              <Spinner /> Ładowanie kanału…
            </p>
          )}
        </div>
      )}
    </div>
  );
}
