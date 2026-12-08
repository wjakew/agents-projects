'use client';

import { PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_STATUSES } from '@ap/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useOpenTask, useTaskUi } from '@/components/task-ui';
import {
  Alert,
  Button,
  EmptyState,
  FilterInput,
  Lozenge,
  PageHeader,
  plural,
  Spinner,
} from '@/components/ui';
import { ago, fmtDate, Person, PriorityIcon, StatusLozenge, useCanWrite } from '@/components/work';
import { type TaskFilters, usePrincipals, useProjects, useTasks } from '@/lib/queries';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';
const sel = 'h-8 rounded-[3px] border border-line bg-bg px-2';

export function TasksList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const openTask = useOpenTask();
  const { openCreate } = useTaskUi();
  const canWrite = useCanWrite();
  const projects = useProjects();
  const people = usePrincipals();
  const filters: TaskFilters = {
    project: params.get('project') ?? undefined,
    assignee: params.get('assignee') ?? undefined,
    status: params.get('status') ?? undefined,
    q: params.get('q') ?? undefined,
  };
  const [q, setQ] = useState(filters.q ?? '');
  const setFilter = (k: keyof TaskFilters, v: string) => {
    const p = new URLSearchParams(params.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    router.replace(p.size ? `${pathname}?${p}` : pathname, { scroll: false });
  };
  // Wyszukiwanie z opóźnieniem, żeby nie odpytywać API przy każdym znaku.
  useEffect(() => {
    const h = setTimeout(() => {
      if ((filters.q ?? '') !== q.trim()) setFilter('q', q.trim());
    }, 300);
    return () => clearTimeout(h);
  });
  const tasks = useTasks(filters);
  const active = Object.values(filters).some(Boolean);
  return (
    <>
      <PageHeader
        crumb="Wszystkie zadania"
        title="Zadania"
        actions={
          canWrite ? (
            <Button
              variant="primary"
              onClick={() =>
                openCreate({
                  projectKey: filters.project && filters.project !== 'none' ? filters.project : null,
                })
              }
            >
              + Utwórz zadanie
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterInput
          placeholder="Szukaj w zadaniach"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-60"
          aria-label="Szukaj w zadaniach"
        />
        <select
          aria-label="Projekt"
          className={sel}
          value={filters.project ?? ''}
          onChange={(e) => setFilter('project', e.target.value)}
        >
          <option value="">Projekt: wszystkie</option>
          <option value="none">Bez projektu</option>
          {projects.data?.map((p) => (
            <option key={p.key} value={p.key}>
              {p.key} · {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Osoba"
          className={sel}
          value={filters.assignee ?? ''}
          onChange={(e) => setFilter('assignee', e.target.value)}
        >
          <option value="">Osoba: wszyscy</option>
          <option value="me">Moje zadania</option>
          <option value="none">Nieprzypisane</option>
          {people.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Status"
          className={sel}
          value={filters.status ?? ''}
          onChange={(e) => setFilter('status', e.target.value)}
        >
          <option value="">Status: wszystkie</option>
          {TASK_STATUSES.map((s) => (
            <option key={s} value={s}>
              {TASK_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        {active ? (
          <Button
            variant="subtle"
            onClick={() => {
              setQ('');
              router.replace(pathname, { scroll: false });
            }}
          >
            Wyczyść filtry
          </Button>
        ) : null}
        <span className="ml-auto text-xs text-sub">
          {tasks.data ? plural(tasks.data.length, ['zadanie', 'zadania', 'zadań']) : ''}
        </span>
      </div>
      {tasks.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : tasks.error ? (
        <Alert>{tasks.error.message}</Alert>
      ) : !tasks.data.length ? (
        <EmptyState title={active ? 'Brak zadań dla tych filtrów' : 'Nie ma jeszcze zadań'}>
          {active
            ? 'Zmień albo wyczyść filtry.'
            : 'Utwórz pierwsze zadanie przyciskiem „+ Utwórz”. Projekt nie jest wymagany.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Klucz</th>
                <th className={th}>Tytuł</th>
                <th className={th}>Projekt</th>
                <th className={th}>Status</th>
                <th className={th}>Priorytet</th>
                <th className={th}>Osoba</th>
                <th className={th}>Termin</th>
                <th className={th}>Zmieniono</th>
              </tr>
            </thead>
            <tbody>
              {tasks.data.map((t) => (
                <tr
                  key={t.key}
                  tabIndex={0}
                  className="cursor-pointer hover:bg-soft focus-visible:bg-soft"
                  onClick={() => openTask(t.key)}
                  onKeyDown={(e) => e.key === 'Enter' && openTask(t.key)}
                >
                  <td className={`${td} text-xs font-medium whitespace-nowrap text-sub`}>{t.key}</td>
                  <td className={`${td} min-w-56`}>
                    {t.title}
                    {t.attachmentCount ? (
                      <span className="ml-1.5 text-xs text-sub">📎{t.attachmentCount}</span>
                    ) : null}
                  </td>
                  <td className={td}>
                    {t.project ? (
                      <Lozenge>{t.project.key}</Lozenge>
                    ) : (
                      <span className="text-sub">Bez projektu</span>
                    )}
                  </td>
                  <td className={td}>
                    <StatusLozenge status={t.status} />
                  </td>
                  <td className={td}>
                    <span className="flex items-center gap-1.5 whitespace-nowrap">
                      <PriorityIcon p={t.priority} />
                      {PRIORITY_LABELS[t.priority]}
                    </span>
                  </td>
                  <td className={`${td} max-w-48`}>
                    <Person p={t.assignee} />
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{t.dueDate ? fmtDate(t.dueDate) : '—'}</td>
                  <td className={`${td} whitespace-nowrap text-sub`}>{ago(t.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
