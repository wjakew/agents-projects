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
import { Icons } from '@/components/icons';
import { LabelDot, LabelList } from '@/components/labels';
import { Picker } from '@/components/picker';
import { useOpenTask, useTaskUi } from '@/components/task-ui';
import {
  Alert,
  Button,
  cx,
  EmptyState,
  FilterInput,
  Lozenge,
  PageHeader,
  plural,
  Spinner,
} from '@/components/ui';
import {
  ago,
  DueDate,
  emptyPersonOption,
  Person,
  PersonAvatar,
  PriorityIcon,
  principalOptions,
  projectOptions,
  StatusLozenge,
  useCanWrite,
} from '@/components/work';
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
    <div className="flex items-center gap-1">
      {Object.keys(current).length && !selected ? (
        naming ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              aria-label="Nazwa filtra"
              placeholder="Nazwa filtra"
              // biome-ignore lint/a11y/noAutofocus: pole pojawia się po kliknięciu „Zapisz”
              autoFocus
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
              className="h-7 w-40 rounded-md border border-line bg-bg px-2 text-[13px] outline-none focus:border-blue"
            />
            <button
              type="submit"
              disabled={!name.trim() || create.isPending}
              className={cx(chip, 'text-blue disabled:opacity-50')}
            >
              {create.isPending ? <Spinner /> : null}
              Zapisz
            </button>
            <button type="button" className={chip} onClick={() => setNaming(false)}>
              Anuluj
            </button>
          </form>
        ) : (
          <button type="button" className={chip} onClick={() => setNaming(true)}>
            Zapisz widok
          </button>
        )
      ) : null}
      {create.error ? <span className="text-xs text-red">{create.error.message}</span> : null}
      {saved.data?.length || selected ? (
        <Picker
          variant="filter"
          align="end"
          aria-label="Zapisane filtry"
          prefix={selected ? 'Widok' : `Zapisane (${saved.data?.length ?? 0})`}
          value={selected?.id ?? ''}
          onChange={(id) => {
            const f = saved.data?.find((x) => x.id === id);
            apply(f ? (f.query as Record<string, string>) : {});
          }}
          options={[
            { value: '', label: 'Brak' },
            ...(saved.data ?? []).map((f) => ({ value: f.id, label: f.name })),
          ]}
        />
      ) : null}
      {selected ? (
        <button
          type="button"
          aria-label={`Usuń zapisany filtr „${selected.name}”`}
          title="Usuń zapisany filtr"
          disabled={remove.isPending}
          onClick={() => remove.mutate(selected.id)}
          className={cx(chip, 'px-1.5 hover:text-red [&_svg]:size-3.5')}
        >
          {remove.isPending ? <Spinner /> : Icons.trash}
        </button>
      ) : null}
    </div>
  );
}

/** Mały przycisk tekstowy na pasku filtrów (wysokość jak chipy). */
const chip =
  'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[13px] whitespace-nowrap text-sub transition-colors hover:bg-hover hover:text-ink disabled:cursor-default';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';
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
              className="max-md:hidden"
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
      <div className="mb-3 flex flex-wrap items-center gap-x-1 gap-y-2">
        <FilterInput
          placeholder="Szukaj…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="mr-1 w-52 max-md:mr-0 max-md:w-full"
          aria-label="Szukaj w zadaniach"
        />
        {/* Na telefonie filtry przewijają się w poziomie w jednym rzędzie. */}
        <div className="contents max-md:-mx-4 max-md:flex max-md:w-[calc(100%+2rem)] max-md:gap-1.5 max-md:overflow-x-auto max-md:px-4 max-md:py-1">
          <Picker
            variant="filter"
            aria-label="Projekt"
            prefix="Projekt"
            searchPlaceholder="Szukaj projektu…"
            value={filters.project ?? ''}
            onChange={(v) => setFilter('project', v)}
            options={[
              { value: '', label: 'Wszystkie projekty' },
              { value: 'none', label: 'Bez projektu' },
              ...projectOptions(projects.data),
            ]}
          />
          <Picker
            variant="filter"
            aria-label="Osoba"
            prefix="Osoba"
            searchable
            searchPlaceholder="Szukaj osoby lub agenta…"
            value={filters.assignee ?? ''}
            onChange={(v) => setFilter('assignee', v)}
            options={[
              { value: '', label: 'Wszyscy' },
              { value: 'me', label: 'Moje zadania' },
              { ...emptyPersonOption('Nieprzypisane'), value: 'none' },
              ...principalOptions(people.data),
            ]}
          />
          <Picker
            variant="filter"
            aria-label="Status"
            prefix="Status"
            value={filters.status ?? ''}
            onChange={(v) => setFilter('status', v)}
            options={[
              { value: '', label: 'Wszystkie' },
              ...TASK_STATUSES.map((st) => ({
                value: st,
                label: TASK_STATUS_LABELS[st],
                render: <StatusLozenge status={st} />,
              })),
            ]}
          />
          <Picker
            variant="filter"
            aria-label="Etykieta"
            prefix="Etykieta"
            searchPlaceholder="Szukaj etykiety…"
            value={filters.label ?? ''}
            onChange={(v) => setFilter('label', v)}
            options={[
              { value: '', label: 'Wszystkie' },
              ...(labels.data ?? []).map((l) => ({
                value: l.name,
                label: l.name,
                icon: <LabelDot color={l.color} />,
                hint: l.tasks,
              })),
            ]}
          />
          <Picker
            variant="filter"
            aria-label="Termin"
            prefix="Termin"
            value={filters.due ?? ''}
            onChange={(v) => setFilter('due', v)}
            options={[
              { value: '', label: 'Dowolny' },
              ...DUE_FILTERS.map((d) => ({ value: d, label: DUE_FILTER_LABELS[d] })),
            ]}
          />
          {active ? (
            <button
              type="button"
              className={cx(chip, 'text-blue hover:text-blue')}
              onClick={() => applyAll({})}
            >
              Wyczyść
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <span className="px-1 text-xs whitespace-nowrap text-sub tabular-nums">
            {tasks.data ? plural(tasks.data.length, ['zadanie', 'zadania', 'zadań']) : ''}
          </span>
          {canWrite ? (
            <>
              <span aria-hidden className="mx-1 h-4 w-px bg-line" />
              <SavedFilters filters={filters} apply={applyAll} />
            </>
          ) : null}
        </div>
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
        <>
          <ul aria-label="Zadania" className="-mx-4 border-t border-line md:hidden">
            {tasks.data.map((t) => (
              <li key={t.key} className="border-b border-line">
                <button
                  type="button"
                  onClick={() => openTask(t.key)}
                  className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left active:bg-soft"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {t.parent ? (
                        <span className="mr-1 text-xs font-normal text-sub">{t.parent.key} ›</span>
                      ) : null}
                      {t.title}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-sub">
                      <PriorityIcon p={t.priority} />
                      <span className="font-mono">{t.key}</span>
                      <StatusLozenge status={t.status} />
                      {t.dueDate ? <DueDate date={t.dueDate} done={t.status === 'done'} short /> : null}
                      {t.subtasks.total ? (
                        <span title="Podzadania gotowe / wszystkie">
                          ☑ {t.subtasks.done}/{t.subtasks.total}
                        </span>
                      ) : null}
                      {t.comments ? <span title="Komentarze">💬 {t.comments}</span> : null}
                    </span>
                    {t.labels.length ? (
                      <span className="mt-1.5 block">
                        <LabelList labels={t.labels} />
                      </span>
                    ) : null}
                  </span>
                  <PersonAvatar p={t.assignee} size={28} />
                </button>
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto max-md:hidden">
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
        </>
      )}
    </>
  );
}
