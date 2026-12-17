'use client';

import type { CommentDto, PrincipalRef } from '@ap/shared';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { type CommentTarget, useCommentMutations, useComments } from '@/lib/collab';
import { usePrincipals } from '@/lib/queries';
import { Button, cx, Lozenge, Spinner } from './ui';
import { ago, PersonAvatar, useCanWrite, useMe } from './work';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Wzmianki w treści jako linki-znaczniki (#mention), renderowane potem jako wyróżnione nazwy. */
export function withMentions(body: string, mentions: PrincipalRef[]): string {
  let out = body;
  for (const m of [...mentions].sort((a, b) => b.name.length - a.name.length)) {
    out = out.replace(
      new RegExp(`(^|[^\\p{L}\\p{N}_.\\[])@${esc(m.name)}(?![\\p{L}\\p{N}_])`, 'giu'),
      (_all, pre: string) => `${pre}[@${m.name}](#mention-${m.kind})`,
    );
  }
  return out;
}

/** Wyróżniona wzmianka: niebieska dla osoby, fioletowa dla agenta (link-znacznik z withMentions). */
export function MentionSpan({ href, children }: { href: string; children: ReactNode }) {
  return (
    <span
      className={cx(
        'rounded-[3px] px-0.5 font-medium',
        href === '#mention-agent' ? 'bg-agentbg text-agent' : 'bg-bluebg text-blue',
      )}
    >
      {children}
    </span>
  );
}

function CommentBody({ c }: { c: CommentDto }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _n, href, children, ...p }) =>
            href?.startsWith('#mention-') ? (
              <MentionSpan href={href}>{children}</MentionSpan>
            ) : (
              <a {...p} href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ),
        }}
      >
        {withMentions(c.body, c.mentions)}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Pole komentarza z podpowiedziami @wzmianek (wzorzec combobox z listą): strzałki wybierają osobę,
 * Enter/Tab wstawia „@Imię Nazwisko”, Esc zamyka listę. Ctrl/⌘+Enter wysyła komentarz.
 */
export function MentionTextarea({
  value,
  onChange,
  onSubmit,
  label,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const people = usePrincipals();
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [query, setQuery] = useState<{ text: string; start: number } | null>(null);
  const [active, setActive] = useState(0);
  const matches = useMemo(() => {
    if (!query) return [];
    const q = query.text.toLowerCase();
    return (people.data ?? []).filter((p) => p.name.toLowerCase().startsWith(q)).slice(0, 6);
  }, [people.data, query]);
  const open = matches.length > 0;

  const detect = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const m = /(^|[^\p{L}\p{N}_.])@([^\s@][^@\n]{0,29}|)$/u.exec(before);
    if (!m) return setQuery(null);
    const q = m[2]!;
    // Po spacji szukamy dalej tylko wtedy, gdy ktoś ma taki początek imienia i nazwiska.
    if (q.includes(' ') && !(people.data ?? []).some((p) => p.name.toLowerCase().startsWith(q.toLowerCase())))
      return setQuery(null);
    setQuery({ text: q, start: caret - q.length - 1 });
    setActive(0);
  };
  const insert = (p: PrincipalRef) => {
    if (!query) return;
    const el = ref.current!;
    const caret = el.selectionStart;
    const next = `${value.slice(0, query.start)}@${p.name} ${value.slice(caret)}`;
    onChange(next);
    setQuery(null);
    const pos = query.start + p.name.length + 2;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="relative">
      <textarea
        ref={ref}
        aria-label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        // biome-ignore lint/a11y/noAutofocus: fokus tylko przy edycji komentarza, którą użytkownik sam otworzył
        autoFocus={autoFocus}
        rows={Math.min(10, Math.max(2, value.split('\n').length))}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          detect(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) => detect(value, (e.target as HTMLTextAreaElement).selectionStart)}
        onBlur={() => window.setTimeout(() => setQuery(null), 150)}
        onKeyDown={(e) => {
          if (open) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const d = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) => (a + d + matches.length) % matches.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              insert(matches[active]!);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setQuery(null);
              return;
            }
          }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit();
          }
        }}
        className="w-full rounded-[3px] border-2 border-line bg-bg p-2 text-sm outline-none focus:border-blue"
      />
      <div
        id={listId}
        role="listbox"
        aria-label="Wspomnij osobę lub agenta"
        hidden={!open}
        className="absolute left-0 z-30 mt-1 w-72 rounded-md border border-line bg-bg py-1 shadow-lg"
      >
        {matches.map((p, i) => (
          <div
            key={p.id}
            id={`${listId}-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={i === active}
            onMouseDown={(e) => {
              e.preventDefault();
              insert(p);
            }}
            className={cx(
              'flex cursor-pointer items-center gap-2 px-3 py-1.5',
              i === active ? 'bg-bluebg' : 'hover:bg-hover',
            )}
          >
            <PersonAvatar p={p} size={20} />
            <span className="truncate">{p.name}</span>
            {p.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function CommentItem({ c, target }: { c: CommentDto; target: CommentTarget }) {
  const me = useMe();
  const { update, remove } = useCommentMutations(target);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.body);
  const [confirm, setConfirm] = useState(false);
  const mine = c.author?.id === me.id;
  const save = () => {
    if (!draft.trim()) return;
    update.mutate({ id: c.id, body: draft }, { onSuccess: () => setEditing(false) });
  };
  return (
    <li className="flex gap-2.5 py-2.5">
      <PersonAvatar p={c.author} size={28} />
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex flex-wrap items-center gap-x-2 text-[13px]">
          <span className="font-semibold">{c.author?.name ?? 'Usunięty użytkownik'}</span>
          {c.author?.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
          <time
            className="text-sub"
            dateTime={c.createdAt}
            title={new Date(c.createdAt).toLocaleString('pl-PL')}
          >
            {ago(c.createdAt)}
          </time>
          {c.editedAt ? <span className="text-sub">(edytowano)</span> : null}
        </div>
        {editing ? (
          <div>
            <MentionTextarea
              label="Edycja komentarza"
              value={draft}
              onChange={setDraft}
              onSubmit={save}
              autoFocus
            />
            <div className="mt-1.5 flex gap-2">
              <Button variant="primary" className="h-7" busy={update.isPending} onClick={save}>
                Zapisz
              </Button>
              <Button variant="subtle" className="h-7" onClick={() => setEditing(false)}>
                Anuluj
              </Button>
            </div>
            {update.error ? <p className="mt-1 text-xs text-red">{update.error.message}</p> : null}
          </div>
        ) : (
          <CommentBody c={c} />
        )}
        {!editing && (mine || me.role === 'admin') ? (
          <div className="mt-1 flex items-center gap-3 text-xs text-sub">
            {mine ? (
              <button
                type="button"
                className="cursor-pointer hover:text-ink hover:underline"
                onClick={() => {
                  setDraft(c.body);
                  setEditing(true);
                }}
              >
                Edytuj
              </button>
            ) : null}
            {confirm ? (
              <>
                <span>Usunąć komentarz?</span>
                <button
                  type="button"
                  className="cursor-pointer font-semibold text-red hover:underline"
                  onClick={() => remove.mutate(c.id)}
                >
                  Usuń
                </button>
                <button
                  type="button"
                  className="cursor-pointer hover:underline"
                  onClick={() => setConfirm(false)}
                >
                  Nie
                </button>
              </>
            ) : (
              <button
                type="button"
                className="cursor-pointer hover:text-ink hover:underline"
                onClick={() => setConfirm(true)}
              >
                Usuń
              </button>
            )}
            {remove.error ? <span className="text-red">{remove.error.message}</span> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Wątek komentarzy pod zadaniem, notatką, diagramem albo projektem. */
export function Comments({ target }: { target: CommentTarget }) {
  const me = useMe();
  const canWrite = useCanWrite();
  const list = useComments(target);
  const { create } = useCommentMutations(target);
  const [body, setBody] = useState('');
  const submit = () => {
    if (!body.trim()) return;
    create.mutate(body, { onSuccess: () => setBody('') });
  };
  return (
    <section aria-label="Komentarze">
      {list.isPending ? (
        <p className="flex items-center gap-2 text-sm text-sub">
          <Spinner /> Ładowanie komentarzy…
        </p>
      ) : list.error ? (
        <p className="text-sm text-red">{list.error.message}</p>
      ) : list.data.length ? (
        <ol className="divide-y divide-line">
          {list.data.map((c) => (
            <CommentItem key={c.id} c={c} target={target} />
          ))}
        </ol>
      ) : (
        <p className="text-sm text-sub">Brak komentarzy.</p>
      )}
      {canWrite ? (
        <div className="mt-2 flex gap-2.5">
          <PersonAvatar
            p={{ id: me.id, name: me.name, avatarColor: me.avatarColor, kind: 'user' }}
            size={28}
          />
          <div className="min-w-0 flex-1">
            <MentionTextarea
              label="Nowy komentarz"
              placeholder="Dodaj komentarz… @ wspomina osobę lub agenta"
              value={body}
              onChange={setBody}
              onSubmit={submit}
            />
            <div className="mt-1.5 flex items-center gap-2">
              <Button
                variant="primary"
                className="h-7"
                busy={create.isPending}
                disabled={!body.trim()}
                onClick={submit}
              >
                Skomentuj
              </Button>
              <span className="text-xs text-sub">Ctrl/⌘+Enter wysyła</span>
            </div>
            {create.error ? <p className="mt-1 text-xs text-red">{create.error.message}</p> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
