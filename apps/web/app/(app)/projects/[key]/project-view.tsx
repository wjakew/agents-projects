'use client';

import type { ProjectDto } from '@ap/shared';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { AskAgentButton } from '@/components/assistant/ask-agent';
import { Board } from '@/components/board';
import { Comments } from '@/components/comments';
import { ActivityHeatmap } from '@/components/heatmap';
import { HistoryButton } from '@/components/history';
import { Picker } from '@/components/picker';
import { Alert, Button, EmptyState, FilterInput, Input, Lozenge, Spinner } from '@/components/ui';
import {
  Attachments,
  ago,
  emptyPersonOption,
  MdField,
  Person,
  PersonAvatar,
  PrincipalSelect,
  principalOptions,
  SectionLabel,
  useCanDelete,
  useCanWrite,
  useMe,
} from '@/components/work';
import {
  useCreateNote,
  useDelete,
  useNotes,
  usePrincipals,
  useProject,
  useProjectFiles,
  useTasks,
  useUpdateProject,
} from '@/lib/queries';

const TABS = [
  ['board', 'Tablica'],
  ['notes', 'Notatki'],
  ['files', 'Pliki'],
  ['discussion', 'Dyskusja'],
  ['settings', 'Szczegóły'],
] as const;
type Tab = (typeof TABS)[number][0];

function BoardTab({ p }: { p: ProjectDto }) {
  const me = useMe();
  const [q, setQ] = useState('');
  const [who, setWho] = useState('');
  const filters = { project: p.key };
  const tasks = useTasks(filters);
  const needle = q.trim().toLowerCase();
  const list = (tasks.data ?? []).filter(
    (t) =>
      (!needle || `${t.key} ${t.title}`.toLowerCase().includes(needle)) &&
      (!who ||
        (who === 'none' ? !t.assignee : who === 'me' ? t.assignee?.id === me.id : t.assignee?.id === who)),
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterInput
          placeholder="Filtruj tablicę"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Filtruj tablicę"
          className="w-56 max-md:min-w-0 max-md:flex-1"
        />
        <Picker
          variant="filter"
          aria-label="Osoba"
          prefix="Osoba"
          searchable
          searchPlaceholder="Szukaj osoby lub agenta…"
          value={who}
          onChange={setWho}
          options={[
            { value: '', label: 'Wszyscy' },
            { value: 'me', label: 'Moje zadania' },
            { ...emptyPersonOption('Nieprzypisane'), value: 'none' },
            ...principalOptions(p.members),
          ]}
        />
        {q || who ? (
          <Button
            variant="subtle"
            onClick={() => {
              setQ('');
              setWho('');
            }}
          >
            Wyczyść filtry
          </Button>
        ) : null}
      </div>
      {tasks.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie tablicy…
        </p>
      ) : tasks.error ? (
        <Alert>{tasks.error.message}</Alert>
      ) : (
        <Board tasks={list} filters={filters} projectKey={p.key} />
      )}
    </>
  );
}

function NotesTab({ p }: { p: ProjectDto }) {
  const notes = useNotes({ project: p.key });
  const create = useCreateNote();
  const router = useRouter();
  const canWrite = useCanWrite() && p.status === 'active';
  return (
    <div className="max-w-3xl">
      {canWrite ? (
        <Button
          variant="primary"
          className="mb-3"
          busy={create.isPending}
          onClick={() =>
            create.mutate(
              { title: 'Nowa notatka', projectKey: p.key },
              { onSuccess: (n) => router.push(`/notes?note=${n.key}&edit=1`) },
            )
          }
        >
          + Nowa notatka
        </Button>
      ) : null}
      {notes.data?.length === 0 ? (
        <EmptyState title="Brak notatek w projekcie">
          Notatki ze spotkań, decyzje i ustalenia trzymaj razem z zadaniami.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {notes.data?.map((n) => (
            <li key={n.key}>
              <Link href={`/notes?note=${n.key}`} className="block px-4 py-3 hover:bg-soft">
                <div className="font-semibold">
                  {n.pinned ? '📌 ' : ''}
                  {n.title}
                </div>
                <div className="truncate text-sm text-sub">{n.excerpt || 'Pusta notatka'}</div>
                <div className="mt-1 text-xs text-sub">
                  {n.key} · {n.updatedBy?.name ?? '—'} · {ago(n.updatedAt)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FilesTab({ p }: { p: ProjectDto }) {
  const files = useProjectFiles(p.key);
  return (
    <div className="max-w-4xl">
      <p className="mb-3 text-sub">Pliki projektu. Załączniki zadań i notatek są przy nich.</p>
      {files.data ? (
        <Attachments ownerType="project" ownerKey={p.key} items={files.data} leadId={p.lead?.id} />
      ) : (
        <Spinner />
      )}
    </div>
  );
}

function SettingsTab({ p }: { p: ProjectDto }) {
  const router = useRouter();
  const canWrite = useCanWrite();
  const canDelete = useCanDelete({ createdBy: null, leadId: p.lead?.id });
  const update = useUpdateProject(p.key);
  const del = useDelete();
  const people = usePrincipals();
  const [name, setName] = useState(p.name);
  const [confirm, setConfirm] = useState(false);
  const memberIds = new Set(p.members.map((m) => m.id));
  const toggleMember = (id: string) => {
    const next = new Set(memberIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    update.mutate({ memberIds: [...next] });
  };
  return (
    <div className="grid max-w-5xl grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div>
        {update.error ? <Alert>{update.error.message}</Alert> : null}
        <SectionLabel>Nazwa</SectionLabel>
        <div className="flex gap-2">
          <Input
            value={name}
            disabled={!canWrite}
            onChange={(e) => setName(e.target.value)}
            aria-label="Nazwa projektu"
          />
          {name.trim() !== p.name ? (
            <Button
              variant="primary"
              className="h-10"
              busy={update.isPending}
              onClick={() => update.mutate({ name: name.trim() })}
            >
              Zapisz
            </Button>
          ) : null}
        </div>
        <div className="flex items-end justify-between">
          <SectionLabel>Opis</SectionLabel>
          <HistoryButton type="project" objectKey={p.key} />
        </div>
        <MdField
          key={p.updatedAt}
          value={p.description}
          disabled={!canWrite}
          onSave={(description) => update.mutateAsync({ description })}
        />
      </div>
      <div>
        <SectionLabel>Lider projektu</SectionLabel>
        <PrincipalSelect
          value={p.lead?.id ?? null}
          disabled={!canWrite}
          label="Lider projektu"
          emptyLabel="Bez lidera"
          onChange={(leadId) => update.mutate({ leadId })}
          variant="field"
        />
        <SectionLabel>Członkowie ({p.members.length})</SectionLabel>
        <ul className="space-y-1">
          {people.data?.map((m) => (
            <li key={m.id}>
              <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded px-1 hover:bg-soft">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--blue)]"
                  checked={memberIds.has(m.id)}
                  disabled={!canWrite || m.id === p.lead?.id || update.isPending}
                  onChange={() => toggleMember(m.id)}
                />
                <Person p={m} size={22} />
                {m.id === p.lead?.id ? <span className="text-xs text-sub">lider</span> : null}
              </label>
            </li>
          ))}
        </ul>
        {canWrite ? (
          <>
            <SectionLabel>Status</SectionLabel>
            <Button
              busy={update.isPending}
              onClick={() => update.mutate({ status: p.status === 'active' ? 'archived' : 'active' })}
            >
              {p.status === 'active' ? 'Archiwizuj projekt' : 'Przywróć z archiwum'}
            </Button>
          </>
        ) : null}
        {canDelete ? (
          <>
            <SectionLabel>Usuwanie</SectionLabel>
            {confirm ? (
              <div className="rounded border border-red p-3 text-sm">
                <p className="mb-2">Projekt z zadaniami, notatkami i plikami trafi do kosza na 30 dni.</p>
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    busy={del.isPending}
                    onClick={() =>
                      del.mutate(`/projects/${p.key}`, { onSuccess: () => router.push('/projects') })
                    }
                  >
                    Przenieś do kosza
                  </Button>
                  <Button variant="subtle" onClick={() => setConfirm(false)}>
                    Anuluj
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="subtle" className="text-red" onClick={() => setConfirm(true)}>
                Usuń projekt
              </Button>
            )}
          </>
        ) : null}
        <p className="mt-6 text-xs text-sub">
          Utworzono {ago(p.createdAt)} · zmieniono {ago(p.updatedAt)}
        </p>
      </div>
    </div>
  );
}

export function ProjectView({ projectKey }: { projectKey: string }) {
  const project = useProject(projectKey);
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'board') as Tab;
  const setTab = (t: Tab) => {
    const p = new URLSearchParams(params.toString());
    if (t === 'board') p.delete('tab');
    else p.set('tab', t);
    p.delete('task');
    router.replace(p.size ? `${pathname}?${p}` : pathname, { scroll: false });
  };
  if (project.isPending)
    return (
      <p className="flex items-center gap-2 text-sub">
        <Spinner /> Ładowanie projektu…
      </p>
    );
  if (project.error)
    return (
      <EmptyState title="Nie znaleziono projektu">
        {project.error.message}.{' '}
        <Link href="/projects" className="text-blue underline">
          Wróć do listy projektów
        </Link>
      </EmptyState>
    );
  const p = project.data;
  return (
    <>
      <div className="mb-1 text-[13px] text-sub">
        <Link href="/projects" className="hover:underline">
          Projekty
        </Link>{' '}
        / {p.name}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <h1 className="text-2xl leading-tight font-semibold tracking-[-0.01em] max-md:text-xl">{p.name}</h1>
        <span className="font-mono text-sm text-sub">{p.key}</span>
        {p.status === 'archived' ? <Lozenge>Zarchiwizowany</Lozenge> : null}
        <span className="flex-1" />
        <AskAgentButton type="project" objectKey={p.key} />
        <div className="flex" title={p.members.map((m) => m.name).join(', ')}>
          {p.members.slice(0, 8).map((m) => (
            <span key={m.id} className="-ml-1 rounded-full border-2 border-bg first:ml-0">
              <PersonAvatar p={m} size={28} />
            </span>
          ))}
        </div>
      </div>
      <ActivityHeatmap project={p.key} title="Aktywność w projekcie" className="mb-4" />
      <div
        role="tablist"
        aria-label="Widoki projektu"
        className="mb-4 flex gap-1 overflow-x-auto border-b border-line max-md:-mx-4 max-md:px-3"
      >
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px h-9 cursor-pointer border-b-2 px-3 font-medium whitespace-nowrap max-md:h-11 ${tab === t ? 'border-blue text-blue' : 'border-transparent text-sub hover:text-ink'}`}
          >
            {label}
            {t === 'notes' && p.stats.notes ? ` (${p.stats.notes})` : ''}
            {t === 'files' && p.stats.files ? ` (${p.stats.files})` : ''}
          </button>
        ))}
      </div>
      {tab === 'board' ? <BoardTab p={p} /> : null}
      {tab === 'notes' ? <NotesTab p={p} /> : null}
      {tab === 'files' ? <FilesTab p={p} /> : null}
      {tab === 'discussion' ? (
        <div className="max-w-3xl">
          <Comments target={{ type: 'project', key: p.key }} />
        </div>
      ) : null}
      {tab === 'settings' ? <SettingsTab p={p} /> : null}
    </>
  );
}
