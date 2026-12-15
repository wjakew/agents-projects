'use client';

import {
  type EmailPreferenceDto,
  type MeDto,
  NOTIFICATION_LABELS,
  NOTIFICATION_TYPE_NAMES,
  type NotificationDto,
  objectHref,
} from '@ap/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useMarkRead, useNotifications } from '@/lib/collab';
import { Icons } from './icons';
import { DesktopNotifyToggle } from './live-notifications';
import { Button, cx, Spinner } from './ui';
import { ago, PersonAvatar } from './work';

function Item({ n, onOpen }: { n: NotificationDto; onOpen: (n: NotificationDto) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(n)}
        className={cx(
          'flex w-full cursor-pointer gap-2.5 px-4 py-2.5 text-left hover:bg-hover max-md:py-3',
          !n.readAt && 'bg-bluebg/50',
        )}
      >
        <PersonAvatar p={n.actor} size={28} />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px]">
            <b className="font-semibold">{n.actor?.name ?? 'System'}</b> {NOTIFICATION_LABELS[n.type]}
            {n.objectKey ? <span className="font-mono text-sub"> {n.objectKey}</span> : null}
          </span>
          <span className="block truncate text-[13px] font-medium">{n.title}</span>
          {n.excerpt ? <span className="line-clamp-2 block text-xs text-sub">{n.excerpt}</span> : null}
          <span className="block text-xs text-sub">{ago(n.createdAt)}</span>
        </span>
        {!n.readAt ? (
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-blue">
            <span className="sr-only">Nieprzeczytane</span>
          </span>
        ) : null}
      </button>
    </li>
  );
}

/** Dzwonek w nagłówku: lista powiadomień, oznaczanie jako przeczytane, e-mail z podsumowaniem. */
export function NotificationBell({ me }: { me: MeDto }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(me.notifyEmail);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [types, setTypes] = useState<EmailPreferenceDto[]>(me.emailTypes);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const list = useNotifications();
  const mark = useMarkRead();
  const unread = list.data?.unread ?? 0;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        setOpen(false);
        button.current?.focus();
        return;
      }
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const openItem = (n: NotificationDto) => {
    if (!n.readAt) mark.mutate({ ids: [n.id] });
    setOpen(false);
    router.push(objectHref(n.objectType, n.objectKey));
  };
  /** Własny wybór typów w e-mailu zbiorczym (obowiązkowych nie da się wyłączyć). */
  const toggleType = async (type: string, v: boolean) => {
    const prev = types;
    const next = types.map((t) => (t.type === type && !t.locked ? { ...t, enabled: v } : t));
    setTypes(next);
    setEmailError(null);
    try {
      const r = await api<MeDto>('/auth/me/preferences', {
        method: 'PATCH',
        body: { emailTypes: next.filter((t) => t.enabled && !t.locked).map((t) => t.type) },
      });
      setTypes(r.emailTypes);
    } catch (e) {
      setTypes(prev);
      setEmailError((e as Error).message);
    }
  };
  const toggleEmail = async (v: boolean) => {
    setEmail(v);
    setEmailError(null);
    try {
      await api('/auth/me/preferences', { method: 'PATCH', body: { notifyEmail: v } });
    } catch (e) {
      setEmail(!v);
      setEmailError((e as Error).message);
    }
  };
  return (
    <div className="relative" ref={ref}>
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread ? `Powiadomienia, nieprzeczytane: ${unread}` : 'Powiadomienia'}
        onClick={() => setOpen((o) => !o)}
        className="relative grid size-11 cursor-pointer place-items-center rounded-full text-sub hover:bg-hover hover:text-ink max-md:text-ink md:size-9"
      >
        {Icons.bell}
        {unread ? (
          <span
            aria-hidden
            className="absolute top-0.5 right-0 grid h-4 min-w-4 place-items-center rounded-full bg-red px-1 text-[10px] leading-none font-bold text-on-accent"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Powiadomienia"
          className="absolute right-0 z-30 mt-1 w-[min(400px,calc(100vw-24px))] rounded-md border border-line bg-bg shadow-lg max-md:fixed max-md:inset-x-2 max-md:top-[52px] max-md:mt-0 max-md:w-auto"
        >
          <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
            <h2 className="font-semibold">Powiadomienia</h2>
            <span className="flex-1" />
            {unread ? (
              <Button
                variant="subtle"
                className="h-7 text-[13px]"
                busy={mark.isPending}
                onClick={() => mark.mutate({ all: true })}
              >
                Oznacz wszystkie jako przeczytane
              </Button>
            ) : null}
          </div>
          {list.isPending ? (
            <p className="flex items-center gap-2 p-4 text-sub">
              <Spinner /> Ładowanie…
            </p>
          ) : list.error ? (
            <p className="p-4 text-sm text-red">{list.error.message}</p>
          ) : !list.data.items.length ? (
            <p className="p-6 text-center text-sm text-sub">
              Nic nowego. Tu pojawią się @wzmianki, przypisania, komentarze i propozycje agentów.
            </p>
          ) : (
            <ul className="max-h-[60vh] divide-y divide-line overflow-auto">
              {list.data.items.map((n) => (
                <Item key={n.id} n={n} onOpen={openItem} />
              ))}
            </ul>
          )}
          <label className="flex cursor-pointer items-center gap-2 border-t border-line px-4 py-2.5 text-[13px]">
            <input
              type="checkbox"
              className="accent-[var(--blue)]"
              checked={email}
              onChange={(e) => toggleEmail(e.target.checked)}
            />
            Wysyłaj nieprzeczytane e-mailem (podsumowanie)
          </label>
          <details className="border-t border-line px-4 py-2 text-[13px]">
            <summary className="cursor-pointer text-sub hover:text-ink">
              Które powiadomienia w e-mailu
            </summary>
            <ul className="mt-1.5 grid gap-1">
              {types.map((t) => (
                <li key={t.type}>
                  <label className={cx('flex items-center gap-2', t.locked ? 'text-sub' : 'cursor-pointer')}>
                    <input
                      type="checkbox"
                      className="accent-[var(--blue)]"
                      checked={t.enabled && (email || t.locked)}
                      disabled={t.locked || !email}
                      onChange={(e) => toggleType(t.type, e.target.checked)}
                    />
                    {NOTIFICATION_TYPE_NAMES[t.type]}
                    {t.locked ? <span className="text-xs">(wymagane przez administratora)</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          </details>
          {emailError ? <p className="px-4 pb-2 text-xs text-red">{emailError}</p> : null}
          <DesktopNotifyToggle />
        </div>
      ) : null}
    </div>
  );
}
