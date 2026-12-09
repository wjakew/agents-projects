'use client';

import {
  DUE_FILTER_LABELS,
  DUE_FILTERS,
  PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
} from '@ap/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { LabelList } from '@/components/labels';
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
import { ago, DueDate, Person, PriorityIcon, StatusLozenge, useCanWrite } from '@/components/work';
import { useLabels, useSavedFilterMutations, useSavedFilters } from '@/lib/collab';
import { type TaskFilters, usePrincipals, useProjects, useTasks } from '@/lib/queries';

const FILTER_KEYS = ['project', 'assignee', 'status', 'label', 'due', 'q'] as const;

/** Zapisane filtry: wybór z listy, zapis bieżącego zestawu pod nazwą, usuwanie. */
function SavedFilters({
  filters,
  apply,
}: {
  filters: TaskFilters;
  apply: (q: Record<string, string>) => void;
}) {
  const saved = useSavedFilters();
  const { create, remove } = useSavedFilterMutations();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const current = Object.fromEntries(Object.entries(filters).filter(([, v]) => !!v)) as Record<
    string,
    string
  >;
  const same = (q: Record<string, string>) => FILTER_KEYS.every((k) => (q[k] ?? '') === (current[k] ?? ''));
  const selected = saved.data?.find((f) => same(f.query as Record<string, string>));
  const save = () => {
    if (!name.trim()) return;
    create.mutate(
      { name: name.trim(), query: current },
      {
        onSuccess: () => {
          setNaming(false);
          setName('');
        },
      },
    );
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <select
        aria-label="Zapisane filtry"
        className={sel}
        value={selected?.id ?? ''}
        onChange={(e) => {
          const f = saved.data?.find((x) => x.id === e.target.value);
          apply(f ? (f.query as Record<string, string>) : {});
        }}
      >
        <option value="">Zapisane filtry{saved.data?.length ? ` (${saved.data.length})` : ''}</option>
        {saved.data?.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      {selected ? (
        <Button variant="subtle" busy={remove.isPending} onClick={() => remove.mutate(selected.id)}>
          Usuń „{selected.name}”
        </Button>
      ) : Object.keys(current).length ? (
        naming ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              aria-label="Nazwa filtra"
              placeholder="Nazwa filtra"
              // biome-ignore lint/a11y/noAutofocus: pole pojawia się po kliknięciu „Zapisz filtr”
              autoFocus
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
              className={`${sel} w-48`}
            />
            <Button type="submit" variant="primary" busy={create.isPending} disabled={!name.trim()}>
              Zapisz
            </Button>
            <Button variant="subtle" onClick={() => setNaming(false)}>
              Anuluj
            </Button>
          </form>
        ) : (
          <Button variant="subtle" onClick={() => setNaming(true)}>
            Zapisz filtr
          </Button>
        )
      ) : null}
      {create.error ? <span className="text-xs text-red">{create.error.message}</span> : null}
    </div>
  );
}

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
  const labels = useLabels();
  const filters: TaskFilters = Object.fromEntries(
    FILTER_KEYS.map((k) => [k, params.get(k) ?? undefined]),
  ) as TaskFilters;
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
  const applyAll = (q: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    for (const k of FILTER_KEYS) p.delete(k);
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    setQ(q.q ?? '');
    router.replace(p.size ? `${pathname}?${p}` : pathname, { scroll: false });
  };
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
        <select
          aria-label="Etykieta"
          className={sel}
          value={filters.label ?? ''}
          onChange={(e) => setFilter('label', e.target.value)}
        >
          <option value="">Etykieta: wszystkie</option>
          {labels.data?.map((l) => (
            <option key={l.id} value={l.name}>
              {l.name} ({l.tasks})
            </option>
          ))}
        </select>
        <select
          aria-label="Termin"
          className={sel}
          value={filters.due ?? ''}
          onChange={(e) => setFilter('due', e.target.value)}
        >
          <option value="">Termin: dowolny</option>
          {DUE_FILTERS.map((d) => (
            <option key={d} value={d}>
              {DUE_FILTER_LABELS[d]}
            </option>
          ))}
        </select>
        {active ? (
          <Button variant="subtle" onClick={() => applyAll({})}>
            Wyczyść filtry
          </Button>
        ) : null}
        <span className="ml-auto text-xs text-sub">
          {tasks.data ? plural(tasks.data.length, ['zadanie', 'zadania', 'zadań']) : ''}
        </span>
      </div>
      {canWrite ? <SavedFilters filters={filters} apply={applyAll} /> : null}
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
                    {t.parent ? <span className="mr-1 text-xs text-sub">{t.parent.key} ›</span> : null}
                    {t.title}
                    {t.attachmentCount ? (
                      <span className="ml-1.5 text-xs text-sub">📎{t.attachmentCount}</span>
                    ) : null}
                    {t.subtasks.total ? (
                      <span className="ml-1.5 text-xs text-sub" title="Podzadania gotowe / wszystkie">
                        ☑ {t.subtasks.done}/{t.subtasks.total}
                      </span>
                    ) : null}
                    {t.comments ? (
                      <span className="ml-1.5 text-xs text-sub" title="Komentarze">
                        💬 {t.comments}
                      </span>
                    ) : null}
                    {t.labels.length ? (
                      <span className="ml-2">
                        <LabelList labels={t.labels} />
                      </span>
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
                  <td className={td}>
                    {t.dueDate ? <DueDate date={t.dueDate} done={t.status === 'done'} /> : '—'}
                  </td>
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
