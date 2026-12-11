'use client';

import type { DiagramListItemDto } from '@ap/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useCreateIntent } from '@/components/create-menu';
import { Picker } from '@/components/picker';
import { Alert, Button, cx, FilterInput, plural, Spinner } from '@/components/ui';
import { ago, PersonAvatar, projectOptions, useCanWrite } from '@/components/work';
import { diagramSvgUrl, useDiagrams, useIsDark } from '@/lib/diagrams';
import { useProjects } from '@/lib/queries';
import { NewDiagramDialog } from './new-diagram';

function Card({ d, dark }: { d: DiagramListItemDto; dark: boolean }) {
  const who = d.updatedBy ?? d.createdBy;
  const n = d.nodeCount + d.edgeCount;
  return (
    <Link
      href={`/diagrams/${d.key}`}
      className="group flex flex-col overflow-hidden rounded-lg border border-line bg-bg transition hover:border-sub/50 hover:shadow-[0_4px_12px_-4px_rgba(9,30,66,.25)] focus-visible:outline-2"
    >
      <div className="flex h-36 items-center justify-center overflow-hidden border-b border-line bg-side p-3 max-sm:h-24 max-sm:p-2">
        {d.nodeCount ? (
          // biome-ignore lint/performance/noImgElement: SVG z API, bez optymalizacji Next.js
          <img
            src={diagramSvgUrl(d.key, d.version, dark)}
            alt=""
            loading="lazy"
            className="h-full w-full object-contain"
          />
        ) : (
          <span className="text-xs text-sub">Pusty diagram</span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3 py-2.5">
        <span className="flex items-center gap-1.5 text-[11px] text-sub">
          <span className="font-semibold">{d.key}</span>
          {d.project ? (
            <span className="rounded bg-soft px-1.5 font-semibold">{d.project.key}</span>
          ) : (
            <span>Bez projektu</span>
          )}
          {d.pinned ? <span title="Przypięty">📌</span> : null}
        </span>
        <span className="line-clamp-2 text-sm font-medium group-hover:text-blue">{d.title}</span>
        <span className="mt-auto flex items-center gap-1.5 pt-1 text-[12px] text-sub">
          {who ? <PersonAvatar p={who} size={18} /> : null}
          <span className="truncate">{who?.name ?? '—'}</span>
          {who?.kind === 'agent' ? (
            <span className="rounded bg-agentbg px-1 text-[10px] font-bold text-agent uppercase">Agent</span>
          ) : null}
          <span className="flex-1" />
          <span className="whitespace-nowrap">
            {n} el. · {ago(d.updatedAt)}
          </span>
        </span>
      </div>
    </Link>
  );
}

export function DiagramsList() {
  const canWrite = useCanWrite();
  const dark = useIsDark();
  const projects = useProjects();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [project, setProject] = useState('');
  const [open, setOpen] = useState(false);
  useCreateIntent('diagram', () => setOpen(true));
  useEffect(() => {
    const h = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(h);
  }, [q]);
  const list = useDiagrams({ project: project || undefined, q: debounced || undefined });
  const items = useMemo(
    () =>
      [...(list.data ?? [])].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
      ),
    [list.data],
  );

  return (
    <div className="mx-auto max-w-[1200px]">
      <p className="text-[13px] text-sub max-md:hidden">Wszystkie diagramy</p>
      <div className="mb-4 flex items-center gap-3 max-md:mb-0">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] max-md:sr-only">Diagramy</h1>
        <span className="flex-1" />
        {canWrite ? (
          <Button variant="primary" className="max-md:hidden" onClick={() => setOpen(true)}>
            + Nowy diagram
          </Button>
        ) : null}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FilterInput
          placeholder="Szukaj w tytułach i etykietach"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Szukaj diagramów"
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
        <span className="flex-1" />
        {list.data ? (
          <span className="text-xs text-sub">
            {plural(list.data.length, ['diagram', 'diagramy', 'diagramów'])}
          </span>
        ) : null}
      </div>
      {list.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3 max-sm:grid-cols-2 max-sm:gap-2">
          {items.map((d) => (
            <Card key={d.key} d={d} dark={dark} />
          ))}
          {canWrite && !debounced && !project ? (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={cx(
                'flex min-h-56 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line p-4 text-center text-sub transition hover:border-blue hover:text-blue',
              )}
            >
              <span className="text-sm font-medium">+ Nowy diagram</span>
              <span className="text-xs">pusty, z szablonu albo z kodu Mermaid</span>
            </button>
          ) : null}
          {!items.length && (debounced || project || !canWrite) ? (
            <p className="col-span-full py-10 text-center text-sub">
              {debounced || project
                ? 'Brak wyników. Zmień wyszukiwanie albo filtr projektu.'
                : 'Nie ma jeszcze diagramów.'}
            </p>
          ) : null}
        </div>
      )}
      <NewDiagramDialog
        open={open}
        onOpenChange={setOpen}
        defaultProject={project && project !== 'none' ? project : ''}
      />
    </div>
  );
}
