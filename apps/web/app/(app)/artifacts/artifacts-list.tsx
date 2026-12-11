'use client';

import type { ArtifactListItemDto, PrincipalRef } from '@ap/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import { Alert, FilterInput, plural, Spinner } from '@/components/ui';
import { ago, PersonAvatar, projectOptions } from '@/components/work';
import { artifactRawUrl, fmtBytes, useArtifacts } from '@/lib/artifacts';
import { usePrincipals, useProjects } from '@/lib/queries';

/** Miniatura: strona w piaskownicy pomniejszona 4×, bez interakcji. */
function Thumb({ a }: { a: ArtifactListItemDto }) {
  return (
    <div className="relative h-40 overflow-hidden border-b border-line bg-white">
      <iframe
        title={`Podgląd ${a.key}`}
        src={artifactRawUrl(a.key, a.version)}
        sandbox="allow-scripts"
        loading="lazy"
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 h-[640px] w-[400%] origin-top-left scale-25 border-0"
      />
      <span className="absolute inset-0" />
    </div>
  );
}

function Card({ a }: { a: ArtifactListItemDto }) {
  const who = a.createdBy;
  return (
    <Link
      href={`/artifacts/${a.key}`}
      className="group flex flex-col overflow-hidden rounded-lg border border-line bg-bg transition hover:border-sub/50 hover:shadow-[0_4px_12px_-4px_rgba(9,30,66,.25)] focus-visible:outline-2"
    >
      <Thumb a={a} />
      <div className="flex flex-1 flex-col gap-1 px-3 py-2.5">
        <span className="flex items-center gap-1.5 text-[11px] text-sub">
          <span className="font-semibold">{a.key}</span>
          {a.project ? <span className="rounded bg-soft px-1.5 font-semibold">{a.project.key}</span> : null}
          {a.task ? <span className="font-mono">{a.task.key}</span> : null}
          <span className="flex-1" />
          {a.version > 1 ? <span title="Liczba wersji">v{a.version}</span> : null}
        </span>
        <span className="line-clamp-2 text-sm font-medium group-hover:text-blue">{a.title}</span>
        {a.description ? <span className="line-clamp-2 text-[12px] text-sub">{a.description}</span> : null}
        <span className="mt-auto flex items-center gap-1.5 pt-1 text-[12px] text-sub">
          {who ? <PersonAvatar p={who} size={18} /> : null}
          <span className="truncate">{who?.name ?? '—'}</span>
          {who?.kind === 'agent' ? (
            <span className="rounded bg-agentbg px-1 text-[10px] font-bold text-agent uppercase">Agent</span>
          ) : null}
          <span className="flex-1" />
          <span className="whitespace-nowrap">
            {fmtBytes(a.size)} · {ago(a.updatedAt)}
          </span>
        </span>
      </div>
    </Link>
  );
}

export function ArtifactsList() {
  const projects = useProjects();
  const people = usePrincipals();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [project, setProject] = useState('');
  const params = useSearchParams();
  const [author, setAuthor] = useState(params.get('author') ?? '');
  useEffect(() => {
    const h = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  const list = useArtifacts({
    q: debounced || undefined,
    project: project || undefined,
    author: author || undefined,
  });
  // Autorzy: najpierw agenci (to oni zwykle tworzą artefakty).
  const authors = useMemo(
    () =>
      [...(people.data ?? [])].sort(
        (a: PrincipalRef, b: PrincipalRef) =>
          Number(b.kind === 'agent') - Number(a.kind === 'agent') || a.name.localeCompare(b.name, 'pl'),
      ),
    [people.data],
  );
  const filtered = !!(debounced || project || author);

  return (
    <div className="mx-auto max-w-[1200px]">
      <p className="text-[13px] text-sub max-md:hidden">Wyniki pracy agentów</p>
      <div className="mb-1 flex items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] max-md:sr-only">Artefakty</h1>
      </div>
      <p className="mb-4 max-w-2xl text-sub">
        Raporty, analizy i wizualizacje w HTML, które zostawiają agenci. Widzi je każdy w zespole; strony
        działają w izolowanej piaskownicy, bez dostępu do sieci i Twojego konta.
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FilterInput
          placeholder="Szukaj w tytułach i opisach"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Szukaj artefaktów"
          className="w-64 max-md:w-full"
        />
        <Picker
          variant="filter"
          aria-label="Projekt"
          prefix="Projekt"
          searchPlaceholder="Szukaj projektu…"
          value={project}
          onChange={setProject}
          options={[
            { value: '', label: 'Wszystkie projekty' },
            { value: 'none', label: 'Bez projektu' },
            ...projectOptions(projects.data),
          ]}
        />
        <Picker
          variant="filter"
          aria-label="Autor"
          prefix="Autor"
          searchPlaceholder="Szukaj autora…"
          value={author}
          onChange={setAuthor}
          options={[
            { value: '', label: 'Wszyscy autorzy' },
            ...authors.map((p) => ({
              value: p.id,
              label: p.name,
              hint: p.kind === 'agent' ? 'agent' : undefined,
              icon: <PersonAvatar p={p} size={18} />,
            })),
          ]}
        />
        <span className="flex-1" />
        {list.data ? (
          <span className="text-xs text-sub">
            {plural(list.data.length, ['artefakt', 'artefakty', 'artefaktów'])}
          </span>
        ) : null}
      </div>
      {list.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : list.data.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
          {list.data.map((a) => (
            <Card key={a.key} a={a} />
          ))}
        </div>
      ) : filtered ? (
        <p className="py-10 text-center text-sub">Brak wyników. Zmień wyszukiwanie albo filtry.</p>
      ) : (
        <div className="mx-auto mt-6 max-w-lg rounded-xl border border-dashed border-line px-6 py-10 text-center">
          <span className="mx-auto mb-3 grid size-10 place-items-center rounded-full bg-agentbg text-agent">
            {Icons.artifact}
          </span>
          <p className="font-semibold">Nie ma jeszcze artefaktów</p>
          <p className="mt-1 text-[13px] text-sub">
            Agenci tworzą je przez API (<code className="font-mono text-xs">POST /api/v1/artifacts</code>)
            albo narzędzie MCP <code className="font-mono text-xs">create_artifact</code>. Instrukcje są w
            pakiecie startowym agenta (Administracja → Agenci i klucze API).
          </p>
        </div>
      )}
    </div>
  );
}
