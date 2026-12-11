'use client';

import type { NoteListItemDto } from '@ap/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Picker } from '@/components/picker';
import { Alert, cx, FilterInput, Spinner } from '@/components/ui';
import { ago, projectOptions, useCanWrite } from '@/components/work';
import { useCreateNote, useNote, useNotes, useProjects } from '@/lib/queries';
import { NoteDocument } from './note-document';

type Sort = 'updated' | 'title';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'updated', label: 'Ostatnio zmienione' },
  { value: 'title', label: 'Tytuł A–Z' },
];

function NoteItem({ n, selected, onClick }: { n: NoteListItemDto; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected ? 'true' : undefined}
      className={cx(
        'relative block w-full cursor-pointer rounded-md px-3 py-2.5 text-left transition-colors',
        selected ? 'bg-bluebg' : 'hover:bg-hover',
      )}
    >
      <span className="flex items-baseline gap-2">
        <span className={cx('min-w-0 flex-1 truncate text-sm font-medium', selected && 'text-blue')}>
          {n.title}
        </span>
        <span className="shrink-0 text-[11px] text-sub">{ago(n.updatedAt)}</span>
      </span>
      <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-sub">
        {n.excerpt || 'Pusta notatka'}
      </span>
      <span className="mt-1.5 flex items-center gap-1.5 text-[11px] text-sub">
        <span className="rounded bg-soft px-1.5 py-px font-medium">{n.project?.key ?? 'Bez projektu'}</span>
        <span>{n.key}</span>
        {n.updatedBy ? <span className="truncate">· {n.updatedBy.name}</span> : null}
      </span>
    </button>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mb-3">
      <h2 className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-sub uppercase">
        {title} <span className="font-normal">{count}</span>
      </h2>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

export function NotesView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const canWrite = useCanWrite();
  const selected = params.get('note');
  const [q, setQ] = useState('');
  const [project, setProject] = useState('');
  const [sort, setSort] = useState<Sort>('updated');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    const s = localStorage.getItem('ap:notes-sort');
    if (s === 'title' || s === 'updated') setSort(s);
  }, []);
  const projects = useProjects();
  const list = useNotes({ project: project || undefined, q: debounced || undefined });
  const note = useNote(selected);
  const focusTitle = params.get('edit') === '1';
  // Parametr edit działa raz: po otwarciu notatki znika z adresu (odświeżenie nie zaznacza tytułu ponownie).
  useEffect(() => {
    if (focusTitle && note.data) router.replace(`${pathname}?note=${note.data.key}`, { scroll: false });
  }, [focusTitle, note.data, router, pathname]);
  const create = useCreateNote();
  const select = (key: string | null, edit = false) => {
    const p = new URLSearchParams();
    if (key) p.set('note', key);
    if (edit) p.set('edit', '1');
    router.replace(p.size ? `${pathname}?${p}` : pathname, { scroll: false });
  };
  // Na szerokim ekranie pokaż pierwszą notatkę, gdy żadna nie jest wybrana.
  // biome-ignore lint/correctness/useExhaustiveDependencies: tylko przy zmianie listy
  useEffect(() => {
    if (!selected && list.data?.[0] && window.matchMedia('(min-width: 900px)').matches)
      select(list.data[0].key);
  }, [list.data, selected]);

  const { pinned, rest } = useMemo(() => {
    const items = [...(list.data ?? [])];
    if (sort === 'title') items.sort((a, b) => a.title.localeCompare(b.title, 'pl'));
    else items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { pinned: items.filter((n) => n.pinned), rest: items.filter((n) => !n.pinned) };
  }, [list.data, sort]);
  const newNote = () =>
    create.mutate(
      { title: 'Nowa notatka', projectKey: project && project !== 'none' ? project : null },
      { onSuccess: (n) => select(n.key, true) },
    );

  return (
    // Układ na całą wysokość obszaru treści (znosi odstępy <main>).
    <div
      className={cx(
        '-mx-4 -mt-5 -mb-10 flex h-[calc(100%+3.75rem)] min-h-[520px] md:-mx-6',
        // Lista na telefonie kończy się nad dolnym paskiem (otwarta notatka go chowa).
        !selected && 'max-md:-mb-[31px] max-md:h-[calc(100%+51px)] max-md:min-h-0',
      )}
    >
      <aside
        aria-label="Lista notatek"
        className={cx(
          'flex w-full shrink-0 flex-col border-line bg-side min-[900px]:w-[320px] min-[900px]:border-r',
          selected && 'max-[899px]:hidden',
        )}
      >
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          <h1 className="text-[15px] font-semibold">Notatki</h1>
          <span className="text-xs text-sub">{list.data ? list.data.length : ''}</span>
          <span className="flex-1" />
          {canWrite ? (
            <button
              type="button"
              onClick={newNote}
              disabled={create.isPending}
              title="Nowa notatka"
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-blue px-2.5 text-[13px] font-medium text-on-accent hover:brightness-110 disabled:opacity-60 max-md:h-9 max-md:px-3"
            >
              {create.isPending ? (
                <Spinner />
              ) : (
                <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden>
                  <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
                </svg>
              )}
              Nowa
            </button>
          ) : null}
        </div>
        <div className="space-y-2 border-b border-line p-3">
          <FilterInput
            placeholder="Szukaj w notatkach…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full"
            aria-label="Szukaj w notatkach"
          />
          <div className="flex items-center gap-1">
            <Picker
              variant="filter"
              aria-label="Projekt"
              prefix="Projekt"
              searchPlaceholder="Szukaj projektu…"
              value={project}
              onChange={setProject}
              className="min-w-0"
              options={[
                { value: '', label: 'Wszystkie projekty' },
                { value: 'none', label: 'Bez projektu' },
                ...projectOptions(projects.data),
              ]}
            />
            <span className="flex-1" />
            <Picker
              variant="inline"
              align="end"
              aria-label="Sortowanie"
              value={sort}
              onChange={(v) => {
                setSort(v as Sort);
                localStorage.setItem('ap:notes-sort', v);
              }}
              options={SORTS}
              className="!w-auto shrink-0 text-xs text-sub"
            />
          </div>
        </div>
        {create.error ? (
          <div className="px-3 pt-3">
            <Alert>{create.error.message}</Alert>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {list.isPending ? (
            <p className="flex items-center gap-2 p-3 text-sub">
              <Spinner /> Ładowanie…
            </p>
          ) : list.error ? (
            <Alert>{list.error.message}</Alert>
          ) : !list.data.length ? (
            <div className="px-4 py-10 text-center">
              <p className="font-medium">
                {debounced || project ? 'Brak wyników' : 'Nie ma jeszcze notatek'}
              </p>
              <p className="mt-1 text-[13px] text-sub">
                {debounced || project
                  ? 'Zmień wyszukiwanie albo filtr projektu.'
                  : 'Notatki mogą należeć do projektu albo istnieć samodzielnie.'}
              </p>
            </div>
          ) : (
            <>
              {pinned.length ? (
                <Section title="Przypięte" count={pinned.length}>
                  {pinned.map((n) => (
                    <NoteItem key={n.key} n={n} selected={n.key === selected} onClick={() => select(n.key)} />
                  ))}
                </Section>
              ) : null}
              {rest.length ? (
                <Section title={pinned.length ? 'Pozostałe' : 'Wszystkie'} count={rest.length}>
                  {rest.map((n) => (
                    <NoteItem key={n.key} n={n} selected={n.key === selected} onClick={() => select(n.key)} />
                  ))}
                </Section>
              ) : null}
            </>
          )}
        </div>
      </aside>

      <section
        aria-label="Notatka"
        className={cx('min-w-0 flex-1 overflow-auto bg-bg', !selected && 'max-[899px]:hidden')}
      >
        {!selected ? (
          <div className="grid h-full place-items-center p-8 text-center">
            <div>
              <p className="font-medium">Wybierz notatkę</p>
              <p className="mt-1 text-[13px] text-sub">albo utwórz nową przyciskiem „Nowa”.</p>
            </div>
          </div>
        ) : note.isPending ? (
          <p className="flex items-center gap-2 p-6 text-sub">
            <Spinner /> Ładowanie notatki…
          </p>
        ) : note.error ? (
          <div className="p-6">
            <Alert>{note.error.message}</Alert>
          </div>
        ) : (
          <NoteDocument
            key={note.data.key}
            note={note.data}
            focusTitle={focusTitle}
            onBack={() => select(null)}
            onOpen={(k) => select(k, true)}
          />
        )}
      </section>
    </div>
  );
}
