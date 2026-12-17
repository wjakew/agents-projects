'use client';

import type { ChatChannelDto } from '@ap/shared';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { cx, FilterInput, Spinner } from '../ui';
import { useCanWrite } from '../work';
import { NewChannelDialog } from './channel-dialogs';
import { ChatIcons } from './chat-icons';

function ChannelLink({
  c,
  active,
  icon,
  label,
  onNavigate,
}: {
  c: ChatChannelDto;
  active: boolean;
  icon: ReactNode;
  label: string;
  onNavigate?: () => void;
}) {
  const unread = !active && c.unread > 0;
  return (
    <Link
      href={`/chat/${c.slug}`}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex h-8 items-center gap-2 rounded-[3px] px-2 text-sm max-md:h-11 max-md:text-[15px]',
        active ? 'bg-bluebg font-semibold text-blue' : 'text-ink hover:bg-hover',
        unread && 'font-bold',
      )}
    >
      <span className={cx(active ? 'text-blue' : 'text-sub')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {unread ? (
        <span className="h-[18px] min-w-[18px] rounded-full bg-red px-[5px] text-center text-[11px] leading-[18px] font-bold text-on-accent">
          {c.mentions ? `@${c.mentions}` : c.unread > 99 ? '99+' : c.unread}
          <span className="sr-only">
            {c.mentions ? ` wzmianki, nieprzeczytane: ${c.unread}` : ' nieprzeczytanych'}
          </span>
        </span>
      ) : null}
    </Link>
  );
}

/** Lista kanałów: Tablica na górze, potem kanały (bez zarchiwizowanych), filtr i nowy kanał. */
export function ChannelSidebar({
  channels,
  loading,
  error,
  activeSlug,
  onNavigate,
  className,
}: {
  channels: ChatChannelDto[];
  loading: boolean;
  error: string | null;
  activeSlug: string;
  onNavigate?: () => void;
  className?: string;
}) {
  const canWrite = useCanWrite();
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const q = filter.trim().toLowerCase();
  const wall = channels.find((c) => c.kind === 'wall');
  const list = channels.filter(
    (c) => c.kind === 'channel' && !c.archived && (!q || c.name.toLowerCase().includes(q)),
  );
  return (
    <nav
      aria-label="Kanały czatu"
      className={cx('flex min-h-0 flex-col border-r border-line bg-side', className)}
    >
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <h2 className="flex-1 text-base font-semibold">Czat</h2>
        {canWrite ? (
          <button
            type="button"
            aria-label="Nowy kanał"
            title="Nowy kanał"
            onClick={() => setCreating(true)}
            className="grid size-8 cursor-pointer place-items-center rounded-[3px] text-sub hover:bg-hover hover:text-ink max-md:size-10"
          >
            {ChatIcons.plus}
          </button>
        ) : null}
      </div>
      <div className="px-3 pb-2">
        <FilterInput
          className="w-full"
          aria-label="Filtruj kanały"
          placeholder="Filtruj kanały"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {loading ? (
          <p className="flex items-center gap-2 px-2 py-2 text-sm text-sub">
            <Spinner /> Ładowanie kanałów…
          </p>
        ) : error ? (
          <p className="px-2 py-2 text-sm text-red">{error}</p>
        ) : (
          <>
            {wall && (!q || 'tablica'.includes(q)) ? (
              <ChannelLink
                c={wall}
                active={activeSlug === wall.slug}
                icon={ChatIcons.wall}
                label="Tablica"
                onNavigate={onNavigate}
              />
            ) : null}
            <h3 className="mx-2 mt-4 mb-1 text-[11px] font-semibold text-sub uppercase">Kanały</h3>
            {list.map((c) => (
              <ChannelLink
                key={c.id}
                c={c}
                active={activeSlug === c.slug}
                icon={ChatIcons.hash}
                label={c.name}
                onNavigate={onNavigate}
              />
            ))}
            {!list.length ? (
              <p className="px-2 py-1 text-[13px] text-sub">
                {q ? 'Brak kanałów o tej nazwie.' : 'Brak kanałów.'}
              </p>
            ) : null}
          </>
        )}
      </div>
      <NewChannelDialog open={creating} onOpenChange={setCreating} />
    </nav>
  );
}
