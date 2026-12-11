'use client';

import { NOTIFICATION_LABELS, type NotificationDto, objectHref } from '@ap/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useMarkRead, useNotifications } from '@/lib/collab';
import { Icons } from './icons';
import { cx } from './ui';
import { PersonAvatar } from './work';

const DESKTOP_KEY = 'ap:desktop-notify';
const TOAST_MS = 8000;
const MAX_TOASTS = 4;

/** Powiadomienia systemowe: tylko po zgodzie przeglądarki i włączeniu w dzwonku. */
export function desktopNotifyEnabled(): boolean {
  return (
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted' &&
    localStorage.getItem(DESKTOP_KEY) === '1'
  );
}

/** Przełącznik w panelu dzwonka. Pyta przeglądarkę o zgodę dopiero po kliknięciu. */
export function DesktopNotifyToggle() {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const ok = typeof Notification !== 'undefined';
    setSupported(ok);
    if (ok) {
      setOn(desktopNotifyEnabled());
      setDenied(Notification.permission === 'denied');
    }
  }, []);
  if (!supported) return null;
  const toggle = async (v: boolean) => {
    if (v && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission();
      setDenied(p === 'denied');
      if (p !== 'granted') return;
    }
    localStorage.setItem(DESKTOP_KEY, v ? '1' : '0');
    setOn(v);
  };
  return (
    <>
      <label className="flex cursor-pointer items-center gap-2 border-t border-line px-4 py-2.5 text-[13px]">
        <input
          type="checkbox"
          className="accent-[var(--blue)]"
          checked={on}
          disabled={denied}
          onChange={(e) => toggle(e.target.checked)}
        />
        Powiadomienia systemowe, gdy karta jest w tle
      </label>
      {denied ? (
        <p className="px-4 pb-2 text-xs text-sub">
          Przeglądarka blokuje powiadomienia tej strony. Zmień to w ustawieniach witryny.
        </p>
      ) : null}
    </>
  );
}

function Toast({
  n,
  onOpen,
  onRead,
  onClose,
}: {
  n: NotificationDto;
  onOpen: () => void;
  onRead: () => void;
  onClose: () => void;
}) {
  const [hover, setHover] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  // Znika sam po kilku sekundach; najechanie myszą albo fokus zatrzymuje (i od nowa zaczyna) odliczanie.
  useEffect(() => {
    if (hover) return;
    const t = setTimeout(() => close.current(), TOAST_MS);
    return () => clearTimeout(t);
  }, [hover]);
  return (
    <div
      role="status"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      className="ap-pop pointer-events-auto relative overflow-hidden rounded-lg border border-line bg-bg shadow-[0_12px_32px_-12px_rgba(9,30,66,.45)]"
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer gap-3 px-4 pt-3 pb-2 text-left hover:bg-soft/60"
      >
        <PersonAvatar p={n.actor} size={32} />
        <span className="min-w-0 flex-1 pr-5">
          <span className="block text-[13px] leading-snug">
            <b className="font-semibold">{n.actor?.name ?? 'System'}</b> {NOTIFICATION_LABELS[n.type]}
            {n.objectKey ? <span className="font-mono text-sub"> {n.objectKey}</span> : null}
          </span>
          <span className="mt-0.5 block truncate text-[13px] font-medium">{n.title}</span>
          {n.excerpt ? <span className="mt-0.5 line-clamp-2 block text-xs text-sub">{n.excerpt}</span> : null}
        </span>
      </button>
      <div className="flex items-center gap-1 px-3 pb-2 pl-[60px] text-xs">
        <button
          type="button"
          onClick={onOpen}
          className="cursor-pointer rounded px-1.5 py-1 font-medium text-blue hover:bg-bluebg"
        >
          Otwórz
        </button>
        <button
          type="button"
          onClick={onRead}
          className="cursor-pointer rounded px-1.5 py-1 text-sub hover:bg-hover hover:text-ink"
        >
          Oznacz jako przeczytane
        </button>
      </div>
      <button
        type="button"
        aria-label="Zamknij powiadomienie"
        onClick={onClose}
        className="absolute top-2 right-2 grid size-6 cursor-pointer place-items-center rounded text-sub hover:bg-hover hover:text-ink [&_svg]:size-3.5"
      >
        {Icons.close}
      </button>
      {/* Pasek czasu do zamknięcia. */}
      <span
        aria-hidden
        className={cx('absolute bottom-0 left-0 h-0.5 bg-blue/60', hover ? 'w-full' : 'ap-toast-timer')}
        style={{ animationDuration: `${TOAST_MS}ms` }}
      />
    </div>
  );
}

/**
 * Powiadomienia na żywo: lista odświeża się po zdarzeniu z SSE (lib/live.ts), a tu wykrywamy nowe
 * nieprzeczytane i pokazujemy je jako dymki (oraz powiadomienia systemowe, gdy karta jest w tle).
 * Licznik nieprzeczytanych trafia też do tytułu karty.
 */
export function LiveNotifications() {
  const list = useNotifications();
  const mark = useMarkRead();
  const router = useRouter();
  const seen = useRef<Set<string> | null>(null);
  const [toasts, setToasts] = useState<NotificationDto[]>([]);
  const unread = list.data?.unread ?? 0;

  useEffect(() => {
    const items = list.data?.items;
    if (!items) return;
    // Pierwsze wczytanie: to, co już było, nie jest „nowe”.
    if (!seen.current) {
      seen.current = new Set(items.map((n) => n.id));
      return;
    }
    const known = seen.current;
    const fresh = items.filter((n) => !n.readAt && !known.has(n.id));
    for (const n of items) known.add(n.id);
    if (!fresh.length) return;
    setToasts((t) => [...fresh, ...t].slice(0, MAX_TOASTS));
    if (document.hidden && desktopNotifyEnabled())
      for (const n of fresh.slice(0, 3)) {
        const sys = new Notification(`${n.actor?.name ?? 'Agents Project'} ${NOTIFICATION_LABELS[n.type]}`, {
          body: [n.objectKey, n.title].filter(Boolean).join(' · '),
          tag: n.id,
          icon: '/icon.svg',
        });
        sys.onclick = () => {
          window.focus();
          router.push(objectHref(n.objectType, n.objectKey));
          sys.close();
        };
      }
  }, [list.data, router]);

  // Licznik w tytule karty; Next podmienia tytuł przy nawigacji, więc pilnujemy go obserwatorem.
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(/^\(\d+\+?\) /, '');
      const want = unread ? `(${unread > 99 ? '99+' : unread}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => obs.disconnect();
  }, [unread]);

  const dismiss = (id: string) => setToasts((t) => t.filter((x) => x.id !== id));
  if (!toasts.length) return null;
  return (
    <section
      aria-label="Nowe powiadomienia"
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-[70] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2 max-md:bottom-[calc(80px+env(safe-area-inset-bottom))]"
    >
      {toasts.map((n) => (
        <Toast
          key={n.id}
          n={n}
          onClose={() => dismiss(n.id)}
          onRead={() => {
            mark.mutate({ ids: [n.id] });
            dismiss(n.id);
          }}
          onOpen={() => {
            mark.mutate({ ids: [n.id] });
            dismiss(n.id);
            router.push(objectHref(n.objectType, n.objectKey));
          }}
        />
      ))}
      {toasts.length > 1 ? (
        <button
          type="button"
          onClick={() => setToasts([])}
          className="pointer-events-auto self-end rounded-md border border-line bg-bg px-2.5 py-1 text-xs text-sub shadow-sm hover:text-ink"
        >
          Zamknij wszystkie
        </button>
      ) : null}
    </section>
  );
}
