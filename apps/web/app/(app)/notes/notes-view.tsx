'use client';

import type { NoteDto } from '@ap/shared';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Comments } from '@/components/comments';
import { HistoryButton } from '@/components/history';
import { Alert, Button, cx, EmptyState, FilterInput, PageHeader, Spinner } from '@/components/ui';
import {
  Attachments,
  ago,
  MdField,
  Person,
  SectionLabel,
  useCanDelete,
  useCanWrite,
} from '@/components/work';
import { useCreateNote, useDelete, useNote, useNotes, useProjects, useUpdateNote } from '@/lib/queries';

function NoteEditor({ note, startEditing }: { note: NoteDto; startEditing: boolean }) {
  const canWrite = useCanWrite();
  const update = useUpdateNote(note.key);
  const del = useDelete();
  const router = useRouter();
  const canDelete = useCanDelete({ createdBy: note.createdBy?.id, leadId: null });
  const [title, setTitle] = useState(note.title);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setTitle(note.title), [note.title]);
  const saveTitle = () => {
    const t = title.trim();
    if (!t) return setTitle(note.title);
    if (t !== note.title) update.mutate({ title: t });
  };
  return (
    <article className="max-w-[760px] px-1 py-1 md:px-6 md:py-4">
      <div className="text-xs font-medium text-sub">{note.key}</div>
      <input
        aria-label="Tytuł notatki"
        value={title}
        disabled={!canWrite}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="-mx-2 mb-1 w-[calc(100%+16px)] rounded-[3px] bg-transparent px-2 py-1 text-[22px] font-semibold outline-none hover:bg-soft focus:ring-2 focus:ring-blue disabled:hover:bg-transparent"
      />
      <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sub">
        <Person p={note.updatedBy ?? note.createdBy} size={20} />
        <span>· zmieniono {ago(note.updatedAt)}</span>
        <span>
          ·{' '}
          {note.project ? (
            <Link href={`/projects/${note.project.key}?tab=notes`} className="text-blue hover:underline">
              Projekt {note.project.key}
            </Link>
          ) : (
            'Bez projektu'
          )}
        </span>
        <span className="flex-1" />
        <HistoryButton type="note" objectKey={note.key} />
        {canWrite ? (
          <Button variant="subtle" className="h-7" onClick={() => update.mutate({ pinned: !note.pinned })}>
            {note.pinned ? 'Odepnij' : 'Przypnij'}
          </Button>
        ) : null}
        {canDelete ? (
          confirm ? (
            <>
              <Button
                variant="danger"
                className="h-7"
                busy={del.isPending}
                onClick={() =>
                  del.mutate(`/notes/${note.key}`, { onSuccess: () => router.replace('/notes') })
                }
              >
                Przenieś do kosza
              </Button>
              <Button variant="subtle" className="h-7" onClick={() => setConfirm(false)}>
                Anuluj
              </Button>
            </>
          ) : (
            <Button variant="subtle" className="h-7" onClick={() => setConfirm(true)}>
              Usuń
            </Button>
          )
        ) : null}
      </div>
      {update.error ? <Alert>{update.error.message}</Alert> : null}
      {note.pendingProposals ? (
        <Alert tone="amber">
          Agent zaproponował zmiany w tej notatce ({note.pendingProposals}).{' '}
          <Link href="/proposals" className="font-medium text-blue hover:underline">
            Przejrzyj propozycje
          </Link>
        </Alert>
      ) : null}
      <MdField
        key={note.key}
        value={note.body}
        onSave={(body) => update.mutateAsync({ body })}
        disabled={!canWrite}
        startEditing={startEditing}
        placeholder="Kliknij, aby pisać. Obsługuje markdown."
        minRows={14}
      />
      <SectionLabel>Załączniki ({note.attachments.length})</SectionLabel>
      <Attachments ownerType="note" ownerKey={note.key} items={note.attachments} />
      <SectionLabel>Komentarze ({note.comments})</SectionLabel>
      <Comments target={{ type: 'note', key: note.key }} />
    </article>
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
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  const projects = useProjects();
  const list = useNotes({ project: project || undefined, q: debounced || undefined });
  const note = useNote(selected);
  const startEditing = params.get('edit') === '1';
  // Parametr edit działa raz: po otwarciu notatki znika z adresu (odświeżenie nie otwiera edytora ponownie).
  useEffect(() => {
    if (startEditing && note.data) router.replace(`${pathname}?note=${note.data.key}`, { scroll: false });
  }, [startEditing, note.data, router, pathname]);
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
  return (
    <>
      <PageHeader
        crumb="Wszystkie notatki"
        title="Notatki"
        actions={
          canWrite ? (
            <Button
              variant="primary"
              busy={create.isPending}
              onClick={() =>
                create.mutate(
                  { title: 'Nowa notatka', projectKey: project && project !== 'none' ? project : null },
                  { onSuccess: (n) => select(n.key, true) },
                )
              }
            >
              + Nowa notatka
            </Button>
          ) : null
        }
      />
      {create.error ? <Alert>{create.error.message}</Alert> : null}
      <div className="grid min-h-[560px] grid-cols-1 rounded-md border border-line min-[900px]:grid-cols-[320px_minmax(0,1fr)]">
        <div className={cx('border-line min-[900px]:border-r', selected && 'max-[899px]:hidden')}>
          <div className="flex flex-col gap-2 border-b border-line p-3">
            <FilterInput
              placeholder="Szukaj w notatkach"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-full"
              aria-label="Szukaj w notatkach"
            />
            <select
              aria-label="Projekt"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              className="h-8 rounded-[3px] border border-line bg-bg px-2"
            >
              <option value="">Wszystkie projekty</option>
              <option value="none">Bez projektu</option>
              {projects.data?.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.key} · {p.name}
                </option>
              ))}
            </select>
          </div>
          {list.isPending ? (
            <p className="flex items-center gap-2 p-4 text-sub">
              <Spinner /> Ładowanie…
            </p>
          ) : !list.data?.length ? (
            <p className="p-4 text-sub">
              {debounced || project ? 'Brak notatek dla tych filtrów.' : 'Nie ma jeszcze notatek.'}
            </p>
          ) : (
            <ul className="max-h-[70vh] overflow-auto">
              {list.data.map((n) => (
                <li key={n.key}>
                  <button
                    type="button"
                    onClick={() => select(n.key)}
                    aria-current={n.key === selected ? 'true' : undefined}
                    className={cx(
                      'block w-full cursor-pointer border-b border-line px-4 py-2.5 text-left',
                      n.key === selected ? 'bg-bluebg' : 'hover:bg-soft',
                    )}
                  >
                    <b className="block truncate font-semibold">
                      {n.pinned ? '📌 ' : ''}
                      {n.title}
                    </b>
                    <span className="block truncate text-[13px] text-sub">
                      {n.excerpt || 'Pusta notatka'}
                    </span>
                    <span className="block text-xs text-sub">
                      {n.project?.key ?? 'Bez projektu'} · {n.updatedBy?.name ?? '—'} · {ago(n.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={cx('min-w-0 p-3', !selected && 'max-[899px]:hidden')}>
          {selected ? (
            <Button variant="subtle" className="mb-2 min-[900px]:hidden" onClick={() => select(null)}>
              ← Lista notatek
            </Button>
          ) : null}
          {!selected ? (
            <EmptyState title="Wybierz notatkę">
              Notatki mogą należeć do projektu albo istnieć samodzielnie.
            </EmptyState>
          ) : note.isPending ? (
            <p className="flex items-center gap-2 p-4 text-sub">
              <Spinner /> Ładowanie notatki…
            </p>
          ) : note.error ? (
            <Alert>{note.error.message}</Alert>
          ) : (
            <NoteEditor note={note.data} startEditing={startEditing} />
          )}
        </div>
      </div>
    </>
  );
}
