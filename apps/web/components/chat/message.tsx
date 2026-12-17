'use client';

import {
  CHAT_LIMITS,
  CHAT_REACTION_LABELS,
  CHAT_REACTIONS,
  type ChatChannelDto,
  type ChatMessageDto,
  type ChatReaction,
} from '@ap/shared';
import * as P from '@radix-ui/react-popover';
import { type ReactNode, useState } from 'react';
import { type PendingMessage, useMessageActions } from '@/lib/chat';
import { Button, cx, Input, Lozenge } from '../ui';
import { PersonAvatar, useCanWrite, useMe } from '../work';
import { ChatIcons, REACTION_ICONS } from './chat-icons';
import { ChatInput } from './chat-input';
import { ChatBody } from './message-body';

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
export const fmtFull = (iso: string) =>
  new Date(iso).toLocaleString('pl-PL', { dateStyle: 'long', timeStyle: 'short' });

export const dayKey = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(iso) === today.toLocaleDateString('sv-SE')) return 'Dzisiaj';
  if (dayKey(iso) === yesterday.toLocaleDateString('sv-SE')) return 'Wczoraj';
  return d.toLocaleDateString('pl-PL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

const SOURCE_HINT: Partial<Record<ChatMessageDto['source'], string>> = {
  api: 'przez API',
  mcp: 'przez MCP',
  mobile: 'z telefonu',
};

const POPOVER =
  'ap-pop z-[60] rounded-lg border border-line bg-bg p-1 shadow-[0_12px_32px_-8px_rgba(9,30,66,.35),0_0_0_1px_rgba(9,30,66,.04)] outline-none';

export const threadHref = (m: ChatMessageDto) =>
  `/chat/${encodeURIComponent(m.channel.slug)}?m=${encodeURIComponent(m.parentId ?? m.id)}`;

/** Nagłówek wiadomości: autor, znacznik agenta, czas, edycja, źródło i przypięcie. */
export function AuthorMeta({
  m,
  className,
  withDate,
}: {
  m: ChatMessageDto;
  className?: string;
  /** Tablica: dzień i godzina zamiast samej godziny. */
  withDate?: boolean;
}) {
  const agent = m.author?.kind === 'agent';
  return (
    <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]', className)}>
      <span className="font-semibold text-ink">{m.author?.name ?? 'Usunięty użytkownik'}</span>
      {agent ? <Lozenge tone="agent">Agent</Lozenge> : null}
      <time className="text-xs text-sub" dateTime={m.createdAt} title={fmtFull(m.createdAt)}>
        {withDate ? `${dayLabel(m.createdAt)}, ${fmtTime(m.createdAt)}` : fmtTime(m.createdAt)}
      </time>
      {m.editedAt && !m.deleted ? (
        <span className="text-xs text-sub" title={`Edytowano ${fmtFull(m.editedAt)}`}>
          (edytowano)
        </span>
      ) : null}
      {SOURCE_HINT[m.source] && (agent || m.source === 'mobile') ? (
        <span className="text-xs text-sub">{SOURCE_HINT[m.source]}</span>
      ) : null}
      {m.pinned && !withDate ? <PinnedMark /> : null}
    </div>
  );
}

export function PinnedMark() {
  return (
    <span className="inline-flex items-center gap-1 rounded-[3px] bg-amberbg px-1.5 text-[11px] leading-[18px] font-semibold text-amber [&_svg]:size-3">
      {ChatIcons.pin}
      Przypięte
    </span>
  );
}

/** Lista reakcji do wyboru; wybór przełącza moją reakcję. */
export function ReactionPicker({
  m,
  trigger,
  onOpenChange,
}: {
  m: ChatMessageDto;
  trigger: ReactNode;
  onOpenChange?: (o: boolean) => void;
}) {
  const { react } = useMessageActions();
  const [open, setOpen] = useState(false);
  const change = (o: boolean) => {
    setOpen(o);
    onOpenChange?.(o);
  };
  return (
    <P.Root open={open} onOpenChange={change}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content side="top" align="end" sideOffset={4} collisionPadding={8} className={POPOVER}>
          <div className="flex gap-0.5">
            {CHAT_REACTIONS.map((code) => {
              const mine = m.reactions.some((r) => r.code === code && r.mine);
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={mine}
                  aria-label={CHAT_REACTION_LABELS[code]}
                  title={CHAT_REACTION_LABELS[code]}
                  onClick={() => {
                    react.mutate({ id: m.id, code, on: !mine });
                    change(false);
                  }}
                  className={cx(
                    'grid size-8 cursor-pointer place-items-center rounded-md [&_svg]:size-4',
                    mine ? 'bg-bluebg text-blue' : 'text-sub hover:bg-hover hover:text-ink',
                  )}
                >
                  {REACTION_ICONS[code]}
                </button>
              );
            })}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

const reactionTitle = (r: ChatMessageDto['reactions'][number]) => {
  const rest = r.count - r.by.length;
  const who = r.by.join(', ') + (rest > 0 ? ` i ${rest} ${rest === 1 ? 'inna osoba' : 'inne osoby'}` : '');
  return `${CHAT_REACTION_LABELS[r.code]}: ${who}`;
};

/** Pigułki reakcji pod wiadomością; moje na niebiesko. */
export function Reactions({ m }: { m: ChatMessageDto }) {
  const canWrite = useCanWrite();
  const { react } = useMessageActions();
  const list = m.reactions.filter((r) => r.count > 0);
  if (!list.length || m.deleted) return null;
  const toggle = (code: ChatReaction, mine: boolean) => react.mutate({ id: m.id, code, on: !mine });
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {list.map((r) => (
        <button
          key={r.code}
          type="button"
          disabled={!canWrite}
          aria-pressed={r.mine}
          title={reactionTitle(r)}
          onClick={() => toggle(r.code, r.mine)}
          className={cx(
            'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-xs font-medium disabled:cursor-default',
            r.mine ? 'border-blue bg-bluebg text-blue' : 'border-line bg-bg text-ink hover:bg-hover',
          )}
        >
          {REACTION_ICONS[r.code]}
          {CHAT_REACTION_LABELS[r.code]} <span className="tabular-nums">{r.count}</span>
        </button>
      ))}
      {canWrite ? (
        <ReactionPicker
          m={m}
          trigger={
            <button
              type="button"
              aria-label="Dodaj reakcję"
              title="Dodaj reakcję"
              className="grid h-6 w-7 cursor-pointer place-items-center rounded-full border border-line text-sub hover:bg-hover hover:text-ink [&_svg]:size-3.5"
            >
              {ChatIcons.plus}
            </button>
          }
        />
      ) : null}
      {react.error ? <span className="text-xs text-red">{react.error.message}</span> : null}
    </div>
  );
}

/** Podgląd wątku: awatary ostatnich autorów, liczba odpowiedzi i czas ostatniej. */
export function ThreadSummary({ m, onOpen }: { m: ChatMessageDto; onOpen: () => void }) {
  if (!m.replyCount) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-1 -ml-1 inline-flex cursor-pointer items-center gap-2 rounded-[3px] px-1 py-0.5 text-[13px] hover:bg-bluebg"
    >
      <span className="flex -space-x-1">
        {m.replyAuthors.slice(0, 3).map((p) => (
          <span key={p.id} className="rounded-full ring-2 ring-bg">
            <PersonAvatar p={p} size={18} />
          </span>
        ))}
      </span>
      <span className="font-semibold text-blue">{replies(m.replyCount)}</span>
      {m.lastReplyAt ? <span className="text-xs text-sub">· ostatnia {fmtTime(m.lastReplyAt)}</span> : null}
    </button>
  );
}

/** 1 odpowiedź, 2 odpowiedzi, 5 odpowiedzi: poza jedynką forma się nie zmienia. */
export const replies = (n: number) => `${n} ${n === 1 ? 'odpowiedź' : 'odpowiedzi'}`;

function ToolbarButton({
  label,
  onClick,
  children,
  active,
}: {
  label: string;
  onClick?: () => void;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'grid size-7 cursor-pointer place-items-center rounded-[3px] hover:bg-hover hover:text-ink max-md:size-9',
        active ? 'text-amber' : 'text-sub',
      )}
    >
      {children}
    </button>
  );
}

/**
 * Pasek akcji nad wiadomością (po najechaniu lub fokusie): reakcja, odpowiedź w wątku, link,
 * edycja (autor), usunięcie z potwierdzeniem (autor lub administrator), przypięcie (zarządzający kanałem).
 */
export function MessageActions({
  m,
  channel,
  onReply,
  onEdit,
  className,
}: {
  m: ChatMessageDto;
  channel: Pick<ChatChannelDto, 'canManage'>;
  onReply?: () => void;
  onEdit?: () => void;
  className?: string;
}) {
  const me = useMe();
  const canWrite = useCanWrite();
  const { remove, pin } = useMessageActions();
  const [confirm, setConfirm] = useState(false);
  const [popover, setPopover] = useState(false);
  const [copied, setCopied] = useState(false);
  if (m.deleted) return null;
  const mine = !!m.author && m.author.id === me.id;
  const canDelete = mine || me.role === 'admin';
  const canPin = channel.canManage && !m.parentId;
  const copy = () => {
    navigator.clipboard
      ?.writeText(`${window.location.origin}${threadHref(m)}`)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };
  const error = remove.error ?? pin.error;
  return (
    <div
      role="toolbar"
      aria-label="Akcje wiadomości"
      className={cx(
        'z-10 flex items-center gap-0.5 rounded-md border border-line bg-bg p-0.5 shadow-sm',
        confirm || popover || copied || error
          ? 'opacity-100'
          : 'pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100',
        className,
      )}
    >
      {confirm ? (
        <span className="flex items-center gap-2 px-2 text-xs">
          <span>Usunąć wiadomość?</span>
          <button
            type="button"
            className="cursor-pointer font-semibold text-red hover:underline"
            onClick={() => remove.mutate(m, { onSuccess: () => setConfirm(false) })}
          >
            Usuń
          </button>
          <button type="button" className="cursor-pointer hover:underline" onClick={() => setConfirm(false)}>
            Nie
          </button>
        </span>
      ) : (
        <>
          {canWrite ? (
            <ReactionPicker
              m={m}
              onOpenChange={setPopover}
              trigger={
                <button
                  type="button"
                  aria-label="Dodaj reakcję"
                  title="Dodaj reakcję"
                  className="grid size-7 cursor-pointer place-items-center rounded-[3px] text-sub hover:bg-hover hover:text-ink max-md:size-9"
                >
                  {ChatIcons.smile}
                </button>
              }
            />
          ) : null}
          {onReply ? (
            <ToolbarButton label="Odpowiedz w wątku" onClick={onReply}>
              {ChatIcons.reply}
            </ToolbarButton>
          ) : null}
          <ToolbarButton label={copied ? 'Skopiowano link' : 'Kopiuj link'} onClick={copy}>
            {copied ? <span className="text-xs text-green">OK</span> : ChatIcons.link}
          </ToolbarButton>
          {mine && onEdit && canWrite ? (
            <ToolbarButton label="Edytuj" onClick={onEdit}>
              {ChatIcons.edit}
            </ToolbarButton>
          ) : null}
          {canPin ? (
            <ToolbarButton
              label={m.pinned ? 'Odepnij' : 'Przypnij'}
              active={!!m.pinned}
              onClick={() => pin.mutate({ id: m.id, on: !m.pinned })}
            >
              {ChatIcons.pin}
            </ToolbarButton>
          ) : null}
          {canDelete ? (
            <ToolbarButton label="Usuń" onClick={() => setConfirm(true)}>
              {ChatIcons.trash}
            </ToolbarButton>
          ) : null}
        </>
      )}
      {error ? <span className="px-1 text-xs text-red">{error.message}</span> : null}
    </div>
  );
}

/** Edycja własnej wiadomości w miejscu: Enter zapisuje, Esc anuluje. Na Tablicy także tytuł. */
export function EditForm({
  m,
  onDone,
  withTitle,
}: {
  m: ChatMessageDto;
  onDone: () => void;
  withTitle?: boolean;
}) {
  const { edit } = useMessageActions();
  const [body, setBody] = useState(m.body);
  const [title, setTitle] = useState(m.title ?? '');
  const save = () => {
    if (!body.trim() || body.length > CHAT_LIMITS.body) return;
    if (body === m.body && (title || null) === (m.title || null)) return onDone();
    edit.mutate(
      { id: m.id, body: body.trim(), ...(withTitle ? { title: title.trim() || null } : {}) },
      { onSuccess: onDone },
    );
  };
  return (
    <div className="mt-1">
      {withTitle ? (
        <Input
          aria-label="Tytuł posta"
          placeholder="Tytuł (opcjonalnie)"
          value={title}
          maxLength={CHAT_LIMITS.title}
          onChange={(e) => setTitle(e.target.value)}
          className="mb-2 h-9 text-sm"
        />
      ) : null}
      <ChatInput
        label="Edycja wiadomości"
        value={body}
        onChange={setBody}
        onSubmit={save}
        onCancel={onDone}
        autoFocus
        toolbar={false}
        maxLength={CHAT_LIMITS.body}
      />
      <div className="mt-1.5 flex items-center gap-2">
        <Button variant="primary" className="h-7" busy={edit.isPending} onClick={save}>
          Zapisz
        </Button>
        <Button variant="subtle" className="h-7" onClick={onDone}>
          Anuluj
        </Button>
        <span className="text-xs text-sub max-md:hidden">Enter zapisuje · Esc anuluje</span>
      </div>
      {edit.error ? <p className="mt-1 text-xs text-red">{edit.error.message}</p> : null}
    </div>
  );
}

export function Tombstone() {
  return <p className="text-sm text-sub italic">Wiadomość usunięta</p>;
}

/** Wiadomość w kanale lub w wątku. Kolejne wiadomości tego samego autora są zgrupowane (bez nagłówka). */
export function MessageItem({
  m,
  channel,
  grouped,
  onOpenThread,
  highlight,
}: {
  m: ChatMessageDto;
  channel: Pick<ChatChannelDto, 'canManage'>;
  grouped?: boolean;
  /** Brak: wiadomość w wątku (bez odpowiedzi w wątku). */
  onOpenThread?: () => void;
  highlight?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <article
      id={`msg-${m.id}`}
      aria-label={`${m.author?.name ?? 'Usunięty użytkownik'}, ${fmtFull(m.createdAt)}`}
      className={cx(
        'group relative flex gap-3 px-4 hover:bg-soft md:px-5',
        grouped ? 'py-0.5' : 'pt-2 pb-0.5',
        highlight && 'bg-bluebg/60',
      )}
    >
      <div className="w-9 shrink-0">
        {grouped ? (
          <time
            dateTime={m.createdAt}
            title={fmtFull(m.createdAt)}
            className="invisible block pt-0.5 text-right text-[11px] leading-5 text-sub group-hover:visible"
          >
            {fmtTime(m.createdAt)}
          </time>
        ) : (
          <PersonAvatar p={m.author} size={36} />
        )}
      </div>
      <div className="min-w-0 flex-1 text-sm">
        {grouped ? (
          m.pinned || m.editedAt ? (
            <div className="flex items-center gap-2">
              {m.pinned ? <PinnedMark /> : null}
              {m.editedAt && !m.deleted ? <span className="text-xs text-sub">(edytowano)</span> : null}
            </div>
          ) : null
        ) : (
          <AuthorMeta m={m} className="mb-0.5" />
        )}
        {editing ? (
          <EditForm m={m} onDone={() => setEditing(false)} />
        ) : m.deleted ? (
          <Tombstone />
        ) : (
          <ChatBody m={m} />
        )}
        <Reactions m={m} />
        {onOpenThread ? <ThreadSummary m={m} onOpen={onOpenThread} /> : null}
      </div>
      {editing ? null : (
        <MessageActions
          m={m}
          channel={channel}
          onReply={onOpenThread}
          onEdit={() => setEditing(true)}
          className="absolute -top-3 right-4"
        />
      )}
    </article>
  );
}

/** Wiadomość w drodze do serwera albo nieudana (z opcjami „Ponów” i „Usuń”). */
export function PendingItem({
  p,
  onRetry,
  onDiscard,
}: {
  p: PendingMessage;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const me = useMe();
  return (
    <div className="flex gap-3 px-4 pt-2 pb-0.5 md:px-5" aria-busy={p.status === 'sending'}>
      <div className="w-9 shrink-0">
        <PersonAvatar p={{ id: me.id, name: me.name, avatarColor: me.avatarColor, kind: 'user' }} size={36} />
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <div className="mb-0.5 flex items-center gap-2 text-[13px]">
          <span className="font-semibold">{me.name}</span>
          {p.status === 'sending' ? <span className="text-xs text-sub">Wysyłanie…</span> : null}
        </div>
        {p.title ? <p className="font-semibold opacity-60">{p.title}</p> : null}
        <p className={cx('break-words whitespace-pre-wrap', p.status === 'sending' ? 'opacity-60' : '')}>
          {p.body}
        </p>
        {p.status === 'error' ? (
          <p role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-xs text-red">
            <span className="font-semibold">Nie wysłano.</span>
            {p.error && p.error !== 'Nie wysłano.' ? <span>{p.error}</span> : null}
            <button
              type="button"
              className="cursor-pointer font-semibold text-blue hover:underline"
              onClick={onRetry}
            >
              Ponów
            </button>
            <button type="button" className="cursor-pointer text-sub hover:underline" onClick={onDiscard}>
              Usuń
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}
