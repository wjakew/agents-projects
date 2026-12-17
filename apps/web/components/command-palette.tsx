'use client';

import { objectHref, type SearchResultDto } from '@ap/shared';
import * as D from '@radix-ui/react-dialog';
import { useRouter } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearch } from '@/lib/collab';
import { requestCreate } from './create-menu';
import { Icons } from './icons';
import { useTaskUi } from './task-ui';
import { useTheme } from './theme';
import { Button, cx, Kbd, Lozenge, Modal, Spinner } from './ui';
import { useCanWrite, useMe } from './work';

type Command = { id: string; label: string; hint?: string; run: () => void };

const Ctx = createContext<{ openPalette: () => void; openHelp: () => void } | null>(null);
export function usePalette() {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePalette poza CommandProvider');
  return c;
}

/** Skróty „g, potem litera”: przejście do sekcji. */
const GO: Record<string, { href: string; label: string }> = {
  t: { href: '/tasks', label: 'Zadania' },
  n: { href: '/notes', label: 'Notatki' },
  d: { href: '/diagrams', label: 'Diagramy' },
  p: { href: '/projects', label: 'Projekty' },
  c: { href: '/chat', label: 'Czat i Tablica' },
  a: { href: '/activity', label: 'Aktywność' },
  r: { href: '/proposals', label: 'Propozycje agentów' },
  k: { href: '/trash', label: 'Kosz' },
};

const typing = (el: EventTarget | null) => {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    !!el.closest('[role=dialog][aria-modal=true]')
  );
};

/**
 * Paleta ⌘K, pomoc skrótów (?) i globalne skróty klawiszowe. Skróty jednoliterowe działają tylko,
 * gdy fokus nie jest w polu tekstowym ani w oknie dialogowym (WCAG 2.1.4).
 */
export function CommandProvider({ children }: { children: ReactNode }) {
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const router = useRouter();
  const { openCreate } = useTaskUi();
  const canWrite = useCanWrite();
  const { toggle } = useTheme();
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
      if (document.querySelector('[role=dialog][data-state=open]')) return;
      const now = Date.now();
      if (g && now - g < 1200) {
        g = 0;
        const dest = GO[e.key.toLowerCase()];
        if (dest) {
          e.preventDefault();
          router.push(dest.href);
        }
        return;
      }
      switch (e.key) {
        case 'g':
          g = now;
          break;
        case '/':
          e.preventDefault();
          setPalette(true);
          break;
        case '?':
          e.preventDefault();
          setHelp(true);
          break;
        case 'c':
          if (canWrite) {
            e.preventDefault();
            openCreate({});
          }
          break;
        case 'D':
          if (e.shiftKey) toggle();
          break;
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [router, openCreate, canWrite, toggle]);
  const value = useMemo(() => ({ openPalette: () => setPalette(true), openHelp: () => setHelp(true) }), []);
  return (
    <Ctx.Provider value={value}>
      {children}
      <Palette open={palette} onClose={() => setPalette(false)} onHelp={() => setHelp(true)} />
      <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
    </Ctx.Provider>
  );
}

const TYPE_LABEL: Record<SearchResultDto['type'], string> = {
  task: 'Zadanie',
  note: 'Notatka',
  project: 'Projekt',
  diagram: 'Diagram',
};

function Palette({ open, onClose, onHelp }: { open: boolean; onClose: () => void; onHelp: () => void }) {
  const router = useRouter();
  const me = useMe();
  const canWrite = useCanWrite();
  const { openCreate } = useTaskUi();
  const { toggle } = useTheme();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = setTimeout(() => setDebounced(q.trim()), 150);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    if (open) {
      setQ('');
      setDebounced('');
      setActive(0);
    }
  }, [open]);
  const search = useSearch(debounced);
  const go = useCallback(
    (href: string) => {
      onClose();
      router.push(href);
    },
    [onClose, router],
  );
  const commands: Command[] = useMemo(() => {
    const c: Command[] = [];
    if (canWrite) {
      c.push({
        id: 'create',
        label: 'Utwórz zadanie',
        hint: 'C',
        run: () => {
          onClose();
          openCreate({});
        },
      });
      c.push({ id: 'note', label: 'Nowa notatka', run: () => go('/notes') });
      c.push({
        id: 'diagram',
        label: 'Nowy diagram',
        run: () => {
          onClose();
          requestCreate('diagram', window.location.pathname, router.push);
        },
      });
    }
    for (const [k, d] of Object.entries(GO))
      c.push({
        id: `go-${k}`,
        label: `Przejdź: ${d.label}`,
        hint: `G ${k.toUpperCase()}`,
        run: () => go(d.href),
      });
    c.push({ id: 'mine', label: 'Moje zadania', run: () => go('/tasks?assignee=me') });
    c.push({
      id: 'theme',
      label: 'Przełącz motyw jasny/ciemny',
      hint: '⇧D',
      run: () => {
        onClose();
        toggle();
      },
    });
    c.push({
      id: 'help',
      label: 'Skróty klawiszowe',
      hint: '?',
      run: () => {
        onClose();
        onHelp();
      },
    });
    if (me.role === 'admin') {
      c.push({ id: 'users', label: 'Administracja: użytkownicy', run: () => go('/admin/users') });
      c.push({ id: 'agents', label: 'Administracja: agenci i klucze API', run: () => go('/admin/agents') });
      c.push({ id: 'mobile-app', label: 'Administracja: aplikacja mobilna', run: () => go('/admin/app') });
      c.push({ id: 'mail', label: 'Administracja: poczta i powiadomienia', run: () => go('/admin/mail') });
    }
    return c;
  }, [canWrite, go, me.role, onClose, onHelp, openCreate, router, toggle]);
  const needle = q.trim().toLowerCase();
  const matched = needle ? commands.filter((c) => c.label.toLowerCase().includes(needle)) : commands;
  const results = debounced ? (search.data ?? []) : [];
  const items: { key: string; run: () => void }[] = [
    ...results.map((r) => ({ key: `r-${r.type}-${r.key}`, run: () => go(objectHref(r.type, r.key)) })),
    ...matched.map((c) => ({ key: `c-${c.id}`, run: c.run })),
  ];
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset zaznaczenia po zmianie wyników
  useEffect(() => setActive(0), [debounced, needle, results.length]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: przewiń do zaznaczonej pozycji
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const optId = (i: number) => `${listId}-${i}`;
  let idx = -1;
  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="ap-overlay fixed inset-0 z-40 bg-[rgba(9,30,66,.5)] backdrop-blur-[2px]" />
        <D.Content
          aria-describedby={undefined}
          className="ap-palette fixed top-[12vh] left-1/2 z-50 w-[min(640px,calc(100%-24px))] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-bg shadow-[0_24px_64px_-12px_rgba(9,30,66,.45)] max-sm:inset-0 max-sm:flex max-sm:w-full max-sm:translate-x-0 max-sm:flex-col max-sm:rounded-none max-sm:border-0"
        >
          <D.Title className="sr-only">Szukaj i wykonaj polecenie</D.Title>
          <div className="flex items-center gap-2 border-b border-line px-4">
            <span className="text-sub">{Icons.search}</span>
            <input
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={items.length ? optId(active) : undefined}
              aria-label="Szukaj zadań, notatek, projektów i poleceń"
              placeholder="Szukaj zadań, notatek, projektów… albo wpisz polecenie"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (!items.length) return;
                  const d = e.key === 'ArrowDown' ? 1 : -1;
                  setActive((a) => (a + d + items.length) % items.length);
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  items[active]?.run();
                }
              }}
              className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-sub"
            />
            {search.isFetching ? <Spinner /> : null}
            <kbd className="rounded border border-line px-1.5 text-[11px] text-sub max-sm:hidden">Esc</kbd>
            <D.Close className="h-11 cursor-pointer px-1 font-medium text-blue sm:hidden">Anuluj</D.Close>
          </div>
          <div
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label="Wyniki"
            className="max-h-[60vh] overflow-auto py-1 max-sm:max-h-none max-sm:flex-1"
          >
            {debounced ? (
              <div role="presentation" className="px-4 pt-2 pb-1 text-[11px] font-semibold text-sub">
                Wyniki wyszukiwania
              </div>
            ) : null}
            {debounced && search.data && !results.length ? (
              <div role="presentation" className="px-4 py-2 text-sm text-sub">
                Nic nie znaleziono dla „{debounced}”.
              </div>
            ) : null}
            {search.error ? (
              <div role="presentation" className="px-4 py-2 text-sm text-red">
                {search.error.message}
              </div>
            ) : null}
            {results.map((r) => {
              idx += 1;
              const i = idx;
              return (
                <div
                  key={`${r.type}-${r.key}`}
                  id={optId(i)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => items[i]?.run()}
                  onKeyDown={undefined}
                  className={cx(
                    'flex cursor-pointer items-center gap-3 px-4 py-2 max-sm:min-h-12',
                    i === active && 'bg-bluebg',
                  )}
                >
                  <Lozenge tone={r.type === 'task' ? 'blue' : r.type === 'note' ? 'amber' : 'grey'}>
                    {TYPE_LABEL[r.type]}
                  </Lozenge>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <span className="font-mono text-[13px] text-sub">{r.key}</span> {r.title}
                    </span>
                    {r.subtitle ? (
                      <span className="block truncate text-xs text-sub">{r.subtitle}</span>
                    ) : null}
                  </span>
                </div>
              );
            })}
            {matched.length ? (
              <div role="presentation" className="px-4 pt-2 pb-1 text-[11px] font-semibold text-sub">
                Polecenia
              </div>
            ) : null}
            {matched.map((c) => {
              idx += 1;
              const i = idx;
              return (
                <div
                  key={c.id}
                  id={optId(i)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={c.run}
                  onKeyDown={undefined}
                  className={cx(
                    'flex cursor-pointer items-center gap-3 px-4 py-2 max-sm:min-h-12',
                    i === active && 'bg-bluebg',
                  )}
                >
                  <span className="flex-1">{c.label}</span>
                  {c.hint ? (
                    <kbd className="rounded border border-line px-1.5 text-[11px] text-sub">{c.hint}</kbd>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line bg-side px-4 py-2 text-xs text-sub max-sm:hidden">
            <span className="inline-flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> wybór
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd> otwiera
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>Esc</Kbd> zamyka
            </span>
            <span className="ml-auto inline-flex items-center gap-1">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd> z każdego miejsca
            </span>
          </p>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

const SHORTCUTS: { group: string; items: [string[], string][] }[] = [
  {
    group: 'Ogólne',
    items: [
      [['⌘', 'K'], 'Paleta: szukaj i wykonaj polecenie'],
      [['/'], 'Szukaj'],
      [['?'], 'Ta pomoc'],
      [['Esc'], 'Zamknij okno lub szczegóły zadania'],
    ],
  },
  {
    group: 'Przejdź do (G, potem…)',
    items: [
      [['G', 'T'], 'Zadania'],
      [['G', 'N'], 'Notatki'],
      [['G', 'D'], 'Diagramy'],
      [['G', 'P'], 'Projekty'],
      [['G', 'A'], 'Aktywność'],
      [['G', 'R'], 'Propozycje agentów'],
      [['G', 'K'], 'Kosz'],
    ],
  },
  {
    group: 'Tworzenie i edycja',
    items: [
      [['C'], 'Utwórz zadanie'],
      [['⌘', '↵'], 'Zapisz opis, wyślij komentarz, utwórz zadanie'],
    ],
  },
  {
    group: 'Wygląd',
    items: [[['⇧', 'D'], 'Przełącz motyw jasny/ciemny']],
  },
];

function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      tone="grey"
      icon={Icons.keyboard}
      title="Skróty klawiszowe"
      description="Pracuj bez myszy. Skróty jednoliterowe nie działają podczas pisania w polu tekstowym."
      footerNote={
        <span className="inline-flex items-center gap-1">
          Na Windows i Linuksie zamiast <Kbd>⌘</Kbd> użyj <Kbd>Ctrl</Kbd>
        </span>
      }
      footer={
        <Button variant="primary" onClick={onClose}>
          Zamknij
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {SHORTCUTS.map((g) => (
          <section key={g.group} className="rounded-lg border border-line p-3">
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-sub uppercase">{g.group}</h3>
            <dl className="grid gap-1.5">
              {g.items.map(([keys, d]) => (
                <div key={d} className="flex items-center gap-3 text-[13px]">
                  <dt className="flex shrink-0 items-center gap-1">
                    {keys.map((k, n) => (
                      <span key={k} className="contents">
                        {n > 0 && keys[0] === 'G' ? (
                          <span className="text-[11px] text-sub">potem</span>
                        ) : null}
                        <Kbd>{k}</Kbd>
                      </span>
                    ))}
                  </dt>
                  <dd className="min-w-0 flex-1 text-right text-ink">{d}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
