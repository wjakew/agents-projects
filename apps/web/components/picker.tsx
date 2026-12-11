'use client';

import * as P from '@radix-ui/react-popover';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Icons } from './icons';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Wyszukiwanie bez wielkości liter i polskich znaków („zolw” znajdzie „Żółw”). */
const norm = (s: string) =>
  s.toLocaleLowerCase('pl').normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l');

export type PickerOption<V extends string = string> = {
  value: V;
  /** Tekst opcji: wyświetlany, przeszukiwany i czytany przez czytniki ekranu. */
  label: string;
  /** Element przed tekstem: awatar, ikona priorytetu, kolor etykiety. */
  icon?: ReactNode;
  /** Dodatkowe słowa do wyszukiwania (np. klucz projektu, e-mail). */
  keywords?: string;
  /** Krótki dopisek po prawej (np. liczba zadań, „Agent”). */
  hint?: ReactNode;
  /** Własny wygląd opcji na liście (np. lozenge statusu); label nadal służy do szukania. */
  render?: ReactNode;
};

/**
 * field: pole formularza (jak Input), filter: przycisk filtra na pasku, inline: wartość w panelu szczegółów.
 * W filtrze pusta wartość to „wszystkie”; wybrany filtr jest podświetlony.
 */
type Variant = 'field' | 'filter' | 'inline';
const TRIGGER: Record<Variant, string> = {
  field:
    'h-10 w-full gap-2 rounded-[3px] border-2 border-line bg-bg px-2 text-base hover:bg-soft focus-visible:border-blue aria-[invalid=true]:border-red data-[state=open]:border-blue',
  // Kompaktowy „chip” bez ramki; pierścień tylko przy fokusie z klawiatury, wybrana wartość na niebiesko.
  filter:
    'h-7 max-w-60 gap-1 rounded-md px-2 text-[13px] text-sub hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-blue data-[state=open]:bg-hover data-[state=open]:text-ink max-md:h-9 max-md:shrink-0 max-md:rounded-full max-md:border max-md:border-line max-md:px-3 max-md:text-ink',
  inline:
    'h-8 w-full gap-2 rounded-[3px] bg-transparent px-1.5 hover:bg-hover data-[state=open]:bg-hover disabled:hover:bg-transparent max-md:h-11',
};
const FILTER_ACTIVE =
  'bg-bluebg text-blue hover:bg-bluebg hover:text-blue data-[state=open]:bg-bluebg data-[state=open]:text-blue';

export const Chevron = () => (
  <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden className="shrink-0 opacity-60">
    <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
  </svg>
);

/** Wspólna warstwa listy: portal nad oknami dialogowymi, szerokość co najmniej taka jak przycisku. */
const SURFACE =
  'ap-pop z-[60] rounded-lg border border-line bg-bg shadow-[0_12px_32px_-8px_rgba(9,30,66,.35),0_0_0_1px_rgba(9,30,66,.04)] outline-none';

export function Picker<V extends string>({
  value,
  onChange,
  options,
  id,
  disabled,
  variant = 'field',
  className,
  placeholder = 'Wybierz…',
  searchable,
  searchPlaceholder = 'Szukaj…',
  renderValue,
  align = 'start',
  prefix,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: {
  value: V;
  onChange: (v: V) => void;
  options: PickerOption<V>[];
  id?: string;
  disabled?: boolean;
  variant?: Variant;
  className?: string;
  placeholder?: string;
  /** Pole wyszukiwania na liście; domyślnie od 8 opcji. */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Własny wygląd wybranej wartości w przycisku. */
  renderValue?: (o: PickerOption<V> | undefined) => ReactNode;
  align?: 'start' | 'end';
  /** Nazwa filtra w przycisku: „Projekt”, po wyborze „Projekt: Nazwa”. */
  prefix?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const withSearch = searchable ?? options.length >= 8;
  const current = options.find((o) => o.value === value);

  const shown = useMemo(() => {
    const q = norm(query.trim());
    return q ? options.filter((o) => norm(`${o.label} ${o.keywords ?? ''}`).includes(q)) : options;
  }, [options, query]);

  // Po otwarciu podświetlamy wybraną opcję; po zmianie zapytania pierwszą pasującą.
  useEffect(() => {
    if (!open) return;
    const i = shown.findIndex((o) => o.value === value);
    setActive(query ? 0 : Math.max(0, i));
  }, [open, query, shown, value]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const choose = (o: PickerOption<V> | undefined) => {
    if (!o) return;
    setOpen(false);
    if (o.value !== value) onChange(o.value);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const last = shown.length - 1;
    const move = (i: number) => {
      e.preventDefault();
      setActive(Math.min(last, Math.max(0, i)));
    };
    if (e.key === 'ArrowDown') move(active + 1);
    else if (e.key === 'ArrowUp') move(active - 1);
    else if (e.key === 'PageDown') move(active + 8);
    else if (e.key === 'PageUp') move(active - 8);
    else if (e.key === 'Home' && !withSearch) move(0);
    else if (e.key === 'End' && !withSearch) move(last);
    else if (e.key === 'Enter' || (e.key === ' ' && !withSearch)) {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === 'Tab') setOpen(false);
    else if (!withSearch && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      // Szukanie przez pisanie (jak w natywnej liście): kolejne litery w ciągu sekundy się sumują.
      const now = Date.now();
      typed.current = {
        text: (now - typed.current.at < 1000 ? typed.current.text : '') + norm(e.key),
        at: now,
      };
      const i = shown.findIndex((o) => norm(o.label).startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  const isFilterActive = variant === 'filter' && value !== '';
  const activeId = shown[active] ? `${listId}-${active}` : undefined;

  return (
    <P.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery('');
      }}
    >
      <P.Trigger asChild disabled={disabled}>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
            }
          }}
          className={cx(
            'inline-flex min-w-0 cursor-pointer items-center text-left outline-none transition-colors disabled:cursor-default',
            TRIGGER[variant],
            isFilterActive && FILTER_ACTIVE,
            className,
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {renderValue ? (
              renderValue(current)
            ) : prefix ? (
              <span className="truncate">
                {prefix}
                {value !== '' && current ? <span className="font-medium">: {current.label}</span> : null}
              </span>
            ) : current ? (
              <>
                {current.icon}
                <span className="truncate">{current.label}</span>
              </>
            ) : (
              <span className="truncate text-sub">{placeholder}</span>
            )}
          </span>
          {disabled && variant === 'inline' ? null : <Chevron />}
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align={align}
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (withSearch ? searchRef.current : listRef.current)?.focus();
          }}
          onKeyDown={onKeyDown}
          className={cx(
            SURFACE,
            'flex max-h-[min(360px,var(--radix-popover-content-available-height))] w-max max-w-[min(360px,calc(100vw-16px))] min-w-[max(180px,var(--radix-popover-trigger-width))] flex-col',
          )}
        >
          {withSearch ? (
            <div className="border-b border-line p-1.5">
              <div className="flex h-8 items-center gap-2 rounded-md bg-soft px-2 text-sub focus-within:ring-2 focus-within:ring-blue">
                {Icons.search}
                <input
                  ref={searchRef}
                  role="combobox"
                  aria-label={searchPlaceholder}
                  aria-controls={listId}
                  aria-expanded
                  aria-autocomplete="list"
                  aria-activedescendant={activeId}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-sub"
                />
              </div>
            </div>
          ) : null}
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-activedescendant={withSearch ? undefined : activeId}
            className="min-h-0 flex-1 overflow-y-auto p-1 outline-none"
          >
            {shown.map((o, i) => {
              const selected = o.value === value;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: klawiatura obsłużona na poziomie listy (aria-activedescendant)
                <div
                  key={o.value}
                  id={`${listId}-${i}`}
                  data-index={i}
                  role="option"
                  tabIndex={-1}
                  aria-selected={selected}
                  onPointerMove={() => active !== i && setActive(i)}
                  onClick={() => choose(o)}
                  className={cx(
                    'flex min-h-8 cursor-pointer items-center gap-2 rounded-[4px] py-1 pr-2 pl-2 text-sm',
                    i === active && 'bg-hover',
                    selected && 'font-medium text-blue',
                  )}
                >
                  {o.render ?? (
                    <>
                      {o.icon}
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      {o.hint ? <span className="shrink-0 text-xs text-sub">{o.hint}</span> : null}
                    </>
                  )}
                  <span className={cx('ml-auto shrink-0 text-blue', !selected && 'invisible')}>
                    {Icons.check}
                  </span>
                </div>
              );
            })}
            {shown.length === 0 ? (
              <p className="px-2 py-3 text-center text-sm text-sub">Brak wyników</p>
            ) : null}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

// ---------- Data ----------

const MONTHS = [
  'styczeń',
  'luty',
  'marzec',
  'kwiecień',
  'maj',
  'czerwiec',
  'lipiec',
  'sierpień',
  'wrzesień',
  'październik',
  'listopad',
  'grudzień',
];
const WEEKDAYS = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];
const pad = (n: number) => String(n).padStart(2, '0');
/** Daty jako „RRRR-MM-DD” w czasie lokalnym, bez przesunięć strefy. */
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d: Date, n: number) => {
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), last));
};
const longDate = (d: Date) =>
  d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const shortDate = (s: string) => {
  const d = fromIso(s);
  return d ? d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
};

const CalendarIcon = (
  <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="shrink-0 text-sub">
    <rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth={1.5} />
    <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" fill="none" stroke="currentColor" strokeWidth={1.5} />
  </svg>
);

/** Wybór daty: kalendarz od poniedziałku, strzałki przesuwają dzień, PageUp/PageDown miesiąc. */
export function DatePicker({
  value,
  onChange,
  id,
  disabled,
  variant = 'field',
  className,
  placeholder = 'Wybierz datę',
  clearable = true,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  disabled?: boolean;
  variant?: Exclude<Variant, 'filter'>;
  className?: string;
  placeholder?: string;
  clearable?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const today = new Date();
  const todayIso = toIso(today);
  const selected = value ? fromIso(value) : null;
  const [focus, setFocus] = useState<Date>(selected ?? today);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${toIso(focus)}"]`)?.focus();
  }, [focus, open]);

  const pick = (d: string) => {
    setOpen(false);
    if (d !== value) onChange(d);
  };

  // Siatka 6 tygodni od poniedziałku przed pierwszym dniem miesiąca.
  const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));

  const onGridKey = (e: KeyboardEvent) => {
    const map: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focus, e.shiftKey ? 12 : 1),
      Home: () => addDays(focus, -((focus.getDay() + 6) % 7)),
      End: () => addDays(focus, 6 - ((focus.getDay() + 6) % 7)),
    };
    const next = map[e.key];
    if (next) {
      e.preventDefault();
      setFocus(next());
    }
  };

  const navBtn =
    'grid size-8 cursor-pointer place-items-center rounded-md text-sub hover:bg-hover hover:text-ink';

  return (
    <P.Root
      open={open}
      onOpenChange={(o) => {
        // Kalendarz otwiera się na wybranej dacie albo na dziś.
        if (o) setFocus(selected ?? new Date());
        setOpen(o);
      }}
    >
      <P.Trigger asChild disabled={disabled}>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel ? `${ariaLabel}: ${selected ? longDate(selected) : 'brak'}` : undefined}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-haspopup="dialog"
          className={cx(
            'inline-flex min-w-0 cursor-pointer items-center text-left outline-none transition-colors disabled:cursor-default',
            TRIGGER[variant],
            className,
          )}
        >
          {variant === 'field' ? CalendarIcon : null}
          <span className={cx('min-w-0 flex-1 truncate', !value && 'text-sub')}>
            {value ? shortDate(value) : placeholder}
          </span>
          {disabled && variant === 'inline' ? null : <Chevron />}
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => {
            // Fokus na wybranym dniu (albo dziś), żeby od razu działały strzałki.
            e.preventDefault();
            gridRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
          }}
          aria-label="Wybór daty"
          className={cx(SURFACE, 'w-[264px] p-3')}
        >
          <div className="mb-2 flex items-center gap-1">
            <span className="flex-1 pl-1 text-sm font-semibold first-letter:uppercase" aria-live="polite">
              {MONTHS[focus.getMonth()]} {focus.getFullYear()}
            </span>
            <button
              type="button"
              aria-label="Poprzedni miesiąc"
              className={navBtn}
              onClick={() => setFocus(addMonths(focus, -1))}
            >
              <span className="rotate-90">
                <Chevron />
              </span>
            </button>
            <button
              type="button"
              aria-label="Następny miesiąc"
              className={navBtn}
              onClick={() => setFocus(addMonths(focus, 1))}
            >
              <span className="-rotate-90">
                <Chevron />
              </span>
            </button>
          </div>
          {/* Dni to przyciski z pełną datą w etykiecie; strzałki przesuwają fokus jak w siatce. */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: obsługa strzałek dla przycisków dni w środku */}
          <div ref={gridRef} onKeyDown={onGridKey}>
            <div aria-hidden className="grid grid-cols-7">
              {WEEKDAYS.map((w) => (
                <span key={w} className="grid h-7 place-items-center text-[11px] font-semibold text-sub">
                  {w}
                </span>
              ))}
            </div>
            {[0, 1, 2, 3, 4, 5].map((r) => (
              <div key={r} className="grid grid-cols-7">
                {days.slice(r * 7, r * 7 + 7).map((d) => {
                  const iso = toIso(d);
                  const isSel = iso === value;
                  const isFocus = iso === toIso(focus);
                  const other = d.getMonth() !== focus.getMonth();
                  return (
                    <span key={iso}>
                      <button
                        type="button"
                        data-day={iso}
                        aria-pressed={isSel}
                        tabIndex={isFocus ? 0 : -1}
                        aria-label={longDate(d)}
                        aria-current={iso === todayIso ? 'date' : undefined}
                        onClick={() => pick(iso)}
                        className={cx(
                          'grid size-[34px] cursor-pointer place-items-center rounded-md text-sm tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-blue',
                          isSel
                            ? 'bg-blue font-semibold text-on-accent'
                            : cx('hover:bg-hover', other ? 'text-sub/60' : 'text-ink'),
                          !isSel &&
                            iso === todayIso &&
                            'font-semibold text-blue ring-1 ring-blue/40 ring-inset',
                        )}
                      >
                        {d.getDate()}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            <button
              type="button"
              onClick={() => pick(todayIso)}
              className="cursor-pointer rounded-md px-2 py-1 text-sm font-medium text-blue hover:bg-bluebg"
            >
              Dziś
            </button>
            {clearable && value ? (
              <button
                type="button"
                onClick={() => pick('')}
                className="cursor-pointer rounded-md px-2 py-1 text-sm text-sub hover:bg-hover hover:text-ink"
              >
                Wyczyść
              </button>
            ) : null}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

/** Lista podpowiedzi pod polem tekstowym (zamiast natywnego datalist). Fokus zostaje w polu. */
export function Suggestions({
  open,
  anchor,
  items,
  active,
  onActive,
  onPick,
  listId,
}: {
  open: boolean;
  anchor: ReactNode;
  items: { value: string; node: ReactNode }[];
  active: number;
  onActive: (i: number) => void;
  onPick: (v: string) => void;
  listId: string;
}) {
  return (
    <P.Root open={open && items.length > 0}>
      <P.Anchor asChild>{anchor}</P.Anchor>
      <P.Portal>
        <P.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={cx(SURFACE, 'max-h-64 min-w-48 overflow-y-auto p-1')}
        >
          <div id={listId} role="listbox" aria-label="Podpowiedzi">
            {items.map((it, i) => (
              <div
                key={it.value}
                id={`${listId}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === active}
                onPointerMove={() => i !== active && onActive(i)}
                // Wybór przed blur pola, żeby nie dodało się wpisanego fragmentu.
                onPointerDown={(e) => {
                  e.preventDefault();
                  onPick(it.value);
                }}
                className={cx(
                  'flex min-h-8 cursor-pointer items-center rounded-[4px] px-2 text-sm',
                  i === active && 'bg-hover',
                )}
              >
                {it.node}
              </div>
            ))}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
