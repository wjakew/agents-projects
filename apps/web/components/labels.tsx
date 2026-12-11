'use client';

import type { LabelColor, LabelDto } from '@ap/shared';
import { useEffect, useId, useState } from 'react';
import { useLabels } from '@/lib/collab';
import { Suggestions } from './picker';
import { cx } from './ui';

/** Kolory etykiet: tło i tekst z kontrastem AA w obu motywach (zmienne w globals.css). */
const COLOR: Record<LabelColor, string> = {
  blue: 'bg-[var(--lbl-blue-bg)] text-[var(--lbl-blue)]',
  green: 'bg-[var(--lbl-green-bg)] text-[var(--lbl-green)]',
  red: 'bg-[var(--lbl-red-bg)] text-[var(--lbl-red)]',
  orange: 'bg-[var(--lbl-orange-bg)] text-[var(--lbl-orange)]',
  purple: 'bg-[var(--lbl-purple-bg)] text-[var(--lbl-purple)]',
  teal: 'bg-[var(--lbl-teal-bg)] text-[var(--lbl-teal)]',
  magenta: 'bg-[var(--lbl-magenta-bg)] text-[var(--lbl-magenta)]',
  gray: 'bg-soft text-sub',
};

const DOT: Record<LabelColor, string> = {
  blue: 'bg-[var(--lbl-blue)]',
  green: 'bg-[var(--lbl-green)]',
  red: 'bg-[var(--lbl-red)]',
  orange: 'bg-[var(--lbl-orange)]',
  purple: 'bg-[var(--lbl-purple)]',
  teal: 'bg-[var(--lbl-teal)]',
  magenta: 'bg-[var(--lbl-magenta)]',
  gray: 'bg-sub',
};
/** Kropka koloru etykiety (np. na liście filtrów). */
export function LabelDot({ color }: { color: LabelColor }) {
  return <span aria-hidden className={cx('size-2.5 shrink-0 rounded-full', DOT[color])} />;
}

export function LabelChip({ label, onRemove }: { label: LabelDto; onRemove?: () => void }) {
  return (
    <span
      className={cx(
        'inline-flex max-w-40 items-center gap-1 rounded-[3px] px-1.5 text-xs leading-5 font-medium',
        COLOR[label.color],
      )}
    >
      <span className="truncate">{label.name}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Usuń etykietę ${label.name}`}
          onClick={onRemove}
          className="-mr-0.5 cursor-pointer rounded-[2px] px-0.5 hover:bg-black/10"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}

export function LabelList({ labels, max = 3 }: { labels: LabelDto[]; max?: number }) {
  if (!labels.length) return null;
  const rest = labels.length - max;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {labels.slice(0, max).map((l) => (
        <LabelChip key={l.id} label={l} />
      ))}
      {rest > 0 ? <span className="text-xs text-sub">+{rest}</span> : null}
    </span>
  );
}

/** Edycja etykiet zadania: chipy z usuwaniem i pole z podpowiedziami istniejących etykiet. */
export function LabelsEditor({
  value,
  onChange,
  disabled,
}: {
  value: LabelDto[];
  onChange: (names: string[]) => void;
  disabled?: boolean;
}) {
  const all = useLabels();
  const listId = useId();
  const [text, setText] = useState('');
  // Lokalna lista nazw: kilka szybkich zmian pod rząd nie nadpisuje się nawzajem przed odpowiedzią serwera.
  const [names, setNames] = useState(() => value.map((l) => l.name));
  const serverNames = value.map((l) => l.name).join('\u0000');
  // biome-ignore lint/correctness/useExhaustiveDependencies: synchronizacja tylko przy zmianie danych z serwera
  useEffect(() => setNames(value.map((l) => l.name)), [serverNames]);
  const commit = (next: string[]) => {
    setNames(next);
    onChange(next);
  };
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const q = text.trim().toLowerCase();
  const suggestions = (all.data ?? [])
    .filter((l) => !names.includes(l.name) && (!q || l.name.toLowerCase().includes(q)))
    .slice(0, 8);
  const pick = (name: string) => {
    setText('');
    if (!names.includes(name)) commit([...names, name]);
  };
  const add = () => {
    const n = text.trim().replace(/,/g, '');
    setText('');
    if (!n || names.some((x) => x.toLowerCase() === n.toLowerCase())) return;
    commit([...names, n]);
  };
  const shown: LabelDto[] = names.map(
    (n) => value.find((l) => l.name === n) ?? { id: `new-${n}`, name: n, color: 'gray' },
  );
  return (
    <div className="flex flex-wrap items-center gap-1 px-1.5 py-1">
      {shown.map((l) => (
        <LabelChip
          key={l.id}
          label={l}
          onRemove={disabled ? undefined : () => commit(names.filter((n) => n !== l.name))}
        />
      ))}
      {disabled ? (
        shown.length ? null : (
          <span className="text-sub">Brak</span>
        )
      ) : (
        <Suggestions
          open={focused}
          listId={listId}
          active={active}
          onActive={setActive}
          onPick={pick}
          items={suggestions.map((l) => ({ value: l.name, node: <LabelChip label={l} /> }))}
          anchor={
            <input
              role="combobox"
              aria-label="Dodaj etykietę"
              aria-autocomplete="list"
              aria-expanded={focused && suggestions.length > 0}
              aria-controls={listId}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              placeholder={shown.length ? '+' : 'Dodaj etykietę'}
              value={text}
              maxLength={30}
              onChange={(e) => {
                setText(e.target.value);
                setActive(-1);
              }}
              onFocus={() => setFocused(true)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const n = suggestions.length;
                  if (n) setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n));
                }
                if (e.key === 'Escape') setFocused(false);
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  const s = suggestions[active];
                  if (s && e.key === 'Enter') pick(s.name);
                  else add();
                }
                if (e.key === 'Backspace' && !text && names.length) commit(names.slice(0, -1));
              }}
              onBlur={() => {
                setFocused(false);
                add();
              }}
              className="h-6 min-w-20 flex-1 rounded-[3px] bg-transparent px-1 text-[13px] outline-none hover:bg-hover focus:bg-bg focus:ring-2 focus:ring-blue"
            />
          }
        />
      )}
    </div>
  );
}
