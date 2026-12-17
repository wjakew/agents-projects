'use client';

import type { PrincipalRef } from '@ap/shared';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type RefSuggestion, useRefSuggestions } from '@/lib/chat';
import { usePrincipals, useProjects } from '@/lib/queries';
import { Icons } from '../icons';
import { cx, Lozenge, Spinner } from '../ui';
import { PersonAvatar } from '../work';
import { ChatIcons } from './chat-icons';
import { REF_TYPE_LABELS } from './message-body';

type Trigger = { kind: '@' | '#'; text: string; start: number };
type Option =
  | { id: string; group: string; kind: 'person'; p: PrincipalRef }
  | { id: string; group: string; kind: 'ref'; r: RefSuggestion };

const REF_GROUPS: [RefSuggestion['type'], string][] = [
  ['task', 'Zadania'],
  ['project', 'Projekty'],
  ['note', 'Notatki'],
  ['diagram', 'Diagramy'],
  ['artifact', 'Artefakty'],
];
const REF_GROUP_ICONS: Record<RefSuggestion['type'], ReactNode> = {
  task: Icons.list,
  project: Icons.folder,
  note: Icons.note,
  diagram: Icons.diagram,
  artifact: Icons.artifact,
};

const MENTION_RE = /(^|[^\p{L}\p{N}_.])@([^\s@][^@\n]{0,29}|)$/u;
const REF_RE = /(^|[^\p{L}\p{N}_/#&-])#([\p{L}\p{N}-]{0,30})$/u;

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = window.setTimeout(() => setD(v), ms);
    return () => window.clearTimeout(t);
  }, [v, ms]);
  return d;
}

/**
 * Pole wiadomości z podpowiedziami (wzorzec combobox z listą): „@” osoby i agenci, „#” projekty, zadania,
 * notatki, diagramy i artefakty. Strzałki wybierają, Enter/Tab wstawia, Esc zamyka listę.
 * Gdy lista jest zamknięta: submitOn="enter" wysyła Enterem (Shift+Enter to nowa linia),
 * submitOn="mod" wysyła Ctrl/⌘+Enter. Esc przy zamkniętej liście wywołuje onCancel.
 */
export function ChatInput({
  value,
  onChange,
  onSubmit,
  onCancel,
  label,
  placeholder,
  autoFocus,
  submitOn = 'enter',
  toolbar = true,
  minRows = 1,
  maxLength,
  inputRef,
  className,
  footer,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  submitOn?: 'enter' | 'mod';
  toolbar?: boolean;
  minRows?: number;
  maxLength?: number;
  inputRef?: Ref<HTMLTextAreaElement>;
  className?: string;
  /** Prawa strona paska narzędzi (np. przycisk wysyłania). */
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(inputRef, () => ref.current!, []);
  const listId = useId();
  const people = usePrincipals();
  const projects = useProjects();
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const refQuery = useDebounced(trigger?.kind === '#' ? trigger.text : '', 150);
  const refs = useRefSuggestions(refQuery);

  const options = useMemo((): Option[] => {
    if (!trigger) return [];
    if (trigger.kind === '@') {
      const q = trigger.text.toLowerCase();
      return (people.data ?? [])
        .filter((p) => p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().includes(` ${q}`))
        .slice(0, 8)
        .map((p) => ({ id: p.id, group: '', kind: 'person', p }));
    }
    const found: RefSuggestion[] = trigger.text
      ? (refs.data ?? [])
      : (projects.data ?? [])
          .filter((p) => p.status === 'active')
          .slice(0, 6)
          .map((p) => ({ type: 'project', key: p.key, title: p.name, subtitle: '' }));
    // Grupy w stałej kolejności; płaska lista do nawigacji strzałkami.
    return REF_GROUPS.flatMap(([type, group]) =>
      found
        .filter((r) => r.type === type)
        .slice(0, 5)
        .map((r): Option => ({ id: `${r.type}-${r.key}`, group, kind: 'ref', r })),
    );
  }, [trigger, people.data, projects.data, refs.data]);
  const open = options.length > 0;
  const searching = trigger?.kind === '#' && !!trigger.text && (refs.isFetching || refQuery !== trigger.text);

  const detect = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const m = MENTION_RE.exec(before);
    if (m) {
      const q = m[2]!;
      // Po spacji szukamy dalej tylko wtedy, gdy ktoś ma taki początek imienia i nazwiska.
      if (
        !q.includes(' ') ||
        (people.data ?? []).some((p) => p.name.toLowerCase().startsWith(q.toLowerCase()))
      ) {
        setTrigger({ kind: '@', text: q, start: caret - q.length - 1 });
        setActive(0);
        return;
      }
    }
    const r = REF_RE.exec(before);
    if (r) {
      const q = r[2]!;
      setTrigger({ kind: '#', text: q, start: caret - q.length - 1 });
      setActive(0);
      return;
    }
    setTrigger(null);
  };

  const replaceRange = (start: number, end: number, text: string, caret: number) => {
    const el = ref.current;
    onChange(`${value.slice(0, start)}${text}${value.slice(end)}`);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };

  const choose = (o: Option) => {
    if (!trigger) return;
    const caret = ref.current?.selectionStart ?? value.length;
    const text = o.kind === 'person' ? `@${o.p.name} ` : `#${o.r.key} `;
    replaceRange(trigger.start, caret, text, trigger.start + text.length);
    setTrigger(null);
  };

  /** Przyciski paska: zawijanie zaznaczenia w markdown albo wstawienie znaku podpowiedzi. */
  const wrap = (before: string, after = before) => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const sel = value.slice(a, b);
    const block = before === '`' && sel.includes('\n');
    const pre = block ? '```\n' : before;
    const post = block ? '\n```' : after;
    replaceRange(
      a,
      b,
      `${pre}${sel}${post}`,
      sel ? a + pre.length + sel.length + post.length : a + pre.length,
    );
  };
  const startTrigger = (ch: '@' | '#') => {
    const el = ref.current;
    if (!el) return;
    const a = el.selectionStart;
    const space = a > 0 && !/\s/.test(value[a - 1]!) ? ' ' : '';
    const next = `${value.slice(0, a)}${space}${ch}${value.slice(el.selectionEnd)}`;
    const caret = a + space.length + 1;
    replaceRange(a, el.selectionEnd, `${space}${ch}`, caret);
    detect(next, caret);
  };

  const over = maxLength !== undefined && value.length > maxLength;
  const activeId = open ? `${listId}-${options[active]?.id}` : undefined;
  const groups = [...new Set(options.map((o) => o.group))];

  return (
    <div
      className={cx(
        'relative rounded-md border border-line bg-bg focus-within:border-blue focus-within:ring-1 focus-within:ring-blue',
        className,
      )}
    >
      <textarea
        ref={ref}
        aria-label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-invalid={over || undefined}
        // biome-ignore lint/a11y/noAutofocus: fokus tylko po otwarciu wątku lub edycji przez użytkownika
        autoFocus={autoFocus}
        rows={Math.min(10, Math.max(minRows, value.split('\n').length))}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          detect(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) => detect(value, e.currentTarget.selectionStart)}
        onBlur={() => window.setTimeout(() => setTrigger(null), 150)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (open) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const d = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) => (a + d + options.length) % options.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              choose(options[active]!);
              return;
            }
          }
          if (e.key === 'Escape') {
            if (trigger) {
              e.preventDefault();
              e.stopPropagation();
              setTrigger(null);
              return;
            }
            if (onCancel) {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
            return;
          }
          if (e.key !== 'Enter') return;
          const mod = e.metaKey || e.ctrlKey;
          // Na ekranie dotykowym Enter to nowa linia (bez Shift na klawiaturze), wysyła przycisk.
          const touch = window.matchMedia('(pointer: coarse)').matches;
          if (submitOn === 'enter' ? !e.shiftKey && !e.altKey && (!touch || mod) : mod) {
            e.preventDefault();
            onSubmit();
          }
        }}
        className="block max-h-60 w-full resize-none bg-transparent px-3 pt-2 pb-1 text-sm leading-relaxed outline-none placeholder:text-sub max-md:text-base"
      />
      {toolbar || footer ? (
        <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
          {toolbar ? (
            <>
              <ToolButton label="Pogrubienie" onClick={() => wrap('**')}>
                <span className="font-bold">B</span>
              </ToolButton>
              <ToolButton label="Kursywa" onClick={() => wrap('_')}>
                <span className="font-serif italic">I</span>
              </ToolButton>
              <ToolButton label="Kod" onClick={() => wrap('`')}>
                {ChatIcons.code}
              </ToolButton>
              <span aria-hidden className="mx-1 h-4 w-px bg-line" />
              <ToolButton label="Wspomnij osobę lub agenta" onClick={() => startTrigger('@')}>
                <span className="font-semibold">@</span>
              </ToolButton>
              <ToolButton
                label="Wstaw projekt, zadanie, notatkę, diagram lub artefakt"
                onClick={() => startTrigger('#')}
              >
                <span className="font-semibold">#</span>
              </ToolButton>
            </>
          ) : null}
          <span className="flex-1" />
          {maxLength !== undefined && value.length > maxLength - 500 ? (
            <span className={cx('mr-2 text-xs tabular-nums', over ? 'font-semibold text-red' : 'text-sub')}>
              {value.length} / {maxLength}
            </span>
          ) : null}
          {footer}
        </div>
      ) : null}
      <div
        id={listId}
        role="listbox"
        aria-label={trigger?.kind === '#' ? 'Wstaw odnośnik do obiektu' : 'Wspomnij osobę lub agenta'}
        hidden={!open && !searching}
        className="absolute bottom-full left-0 z-30 mb-1 max-h-72 w-80 max-w-[calc(100vw-24px)] overflow-y-auto rounded-md border border-line bg-bg py-1 shadow-lg"
      >
        {!open && searching ? (
          <p className="flex items-center gap-2 px-3 py-1.5 text-[13px] text-sub">
            <Spinner /> Szukanie…
          </p>
        ) : null}
        {groups.map((g) => (
          // biome-ignore lint/a11y/useSemanticElements: grupa opcji w listbox (wzorzec ARIA), nie formularz
          <div key={g || 'people'} role="group" aria-label={g || 'Osoby i agenci'}>
            {g ? (
              <div aria-hidden className="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold text-sub uppercase">
                {g}
              </div>
            ) : null}
            {options
              .map((o, i) => [o, i] as const)
              .filter(([o]) => o.group === g)
              .map(([o, i]) => (
                <div
                  key={o.id}
                  id={`${listId}-${o.id}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(o);
                  }}
                  className={cx(
                    'flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm',
                    i === active ? 'bg-bluebg' : 'hover:bg-hover',
                  )}
                >
                  {o.kind === 'person' ? (
                    <>
                      <PersonAvatar p={o.p} size={20} />
                      <span className="truncate">{o.p.name}</span>
                      {o.p.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
                    </>
                  ) : (
                    <>
                      <span className="text-sub">{REF_GROUP_ICONS[o.r.type]}</span>
                      <span className="shrink-0 font-mono text-[13px] font-semibold text-blue">
                        {o.r.key}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{o.r.title}</span>
                      <span className="sr-only">{REF_TYPE_LABELS[o.r.type]}</span>
                    </>
                  )}
                </div>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function ToolButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="grid size-7 cursor-pointer place-items-center rounded-[3px] text-[13px] text-sub hover:bg-hover hover:text-ink max-md:size-9"
    >
      {children}
    </button>
  );
}
