'use client';

import {
  PRIORITY_LABELS,
  TASK_PRIORITIES,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  type TaskDetailDto,
  type TaskPriority,
  type TaskStatus,
} from '@ap/shared';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { ApiError } from '@/lib/api';
import { useCreateTask, useDelete, useProjects, useTask, useUpdateTask } from '@/lib/queries';
import { AskAgentButton } from './assistant/ask-agent';
import { Comments } from './comments';
import { HistoryButton } from './history';
import { Icons } from './icons';
import { LabelsEditor } from './labels';
import { DatePicker, Picker } from './picker';
import { Alert, Button, cx, Field, Input, Kbd, Modal, Spinner } from './ui';
import {
  Attachments,
  ago,
  MdField,
  Person,
  PersonAvatar,
  PrincipalSelect,
  PriorityIcon,
  PrioritySelect,
  projectOptions,
  SectionLabel,
  StatusLozenge,
  StatusSelect,
  useCanDelete,
  useCanWrite,
} from './work';

type CreateDefaults = { projectKey?: string | null; status?: TaskStatus };
const Ctx = createContext<{ openCreate: (d?: CreateDefaults) => void } | null>(null);

export function useTaskUi() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTaskUi poza TaskUiProvider');
  return c;
}

/** Otwiera szufladę zadania przez parametr ?task=KEY: link do zadania można skopiować i wysłać. */
export function useOpenTask() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return useCallback(
    (key: string | null) => {
      const p = new URLSearchParams(params.toString());
      if (key) p.set('task', key);
      else p.delete('task');
      const s = p.toString();
      router.push(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [router, pathname, params],
  );
}

export function TaskUiProvider({ children }: { children: ReactNode }) {
  const [create, setCreate] = useState<CreateDefaults | null>(null);
  return (
    <Ctx.Provider value={{ openCreate: (d) => setCreate(d ?? {}) }}>
      {children}
      <TaskDrawer />
      <CreateTaskDialog defaults={create} onClose={() => setCreate(null)} />
    </Ctx.Provider>
  );
}

function CreateTaskDialog({ defaults, onClose }: { defaults: CreateDefaults | null; onClose: () => void }) {
  const projects = useProjects();
  const create = useCreateTask();
  const openTask = useOpenTask();
  const [title, setTitle] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [labels, setLabels] = useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset formularza przy każdym otwarciu
  useEffect(() => {
    if (!defaults) return;
    setTitle('');
    setProjectKey(defaults.projectKey ?? '');
    setAssigneeId(null);
    setStatus(defaults.status ?? 'todo');
    setPriority('medium');
    setDueDate('');
    setDescription('');
    setLabels('');
    create.reset();
  }, [defaults]);
  const err = create.error instanceof ApiError ? create.error : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(
      {
        title,
        projectKey: projectKey || null,
        assigneeId,
        status,
        priority,
        dueDate: dueDate || null,
        description,
        labels: labels
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean),
      },
      {
        onSuccess: (t) => {
          onClose();
          openTask(t.key);
        },
      },
    );
  };
  const project = projects.data?.find((p) => p.key === projectKey);
  const labelList = labels
    .split(',')
    .map((l) => l.trim())
    .filter(Boolean);
  const day = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const QUICK: [string, number][] = [
    ['Dziś', 0],
    ['Jutro', 1],
    ['Za tydzień', 7],
  ];
  const selectCls = 'h-9 text-sm';
  return (
    <Modal
      open={!!defaults}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      icon={Icons.list}
      title="Utwórz zadanie"
      description={
        project ? (
          <>
            W projekcie <span className="font-medium text-ink">{project.name}</span>. Klucz zadania:{' '}
            <span className="font-mono">{project.key}-…</span>
          </>
        ) : (
          <>
            Zadanie bez projektu (klucz <span className="font-mono">T-…</span>). Projekt możesz przypisać
            później.
          </>
        )
      }
      aside={
        <div className="grid gap-0.5">
          <Field label="Projekt">
            {(id) => (
              <Picker
                id={id}
                className={selectCls}
                value={projectKey}
                onChange={setProjectKey}
                searchPlaceholder="Szukaj projektu…"
                options={[
                  { value: '', label: 'Bez projektu' },
                  ...projectOptions(projects.data?.filter((p) => p.status === 'active')),
                ]}
              />
            )}
          </Field>
          <Field label="Osoba przypisana" hint="Może to być też agent.">
            {(id, d) => (
              <PrincipalSelect
                id={id}
                aria-describedby={d}
                variant="field"
                className={selectCls}
                value={assigneeId}
                onChange={setAssigneeId}
              />
            )}
          </Field>
          <Field label="Status">
            {(id) => (
              <Picker
                id={id}
                className={selectCls}
                value={status}
                onChange={setStatus}
                options={TASK_STATUSES.map((s) => ({
                  value: s,
                  label: TASK_STATUS_LABELS[s],
                  render: <StatusLozenge status={s} />,
                }))}
                renderValue={(o) => (o ? <StatusLozenge status={o.value} /> : null)}
              />
            )}
          </Field>
          <Field label="Priorytet">
            {(id) => (
              <Picker
                id={id}
                className={selectCls}
                value={priority}
                onChange={setPriority}
                options={TASK_PRIORITIES.map((p) => ({
                  value: p,
                  label: PRIORITY_LABELS[p],
                  icon: <PriorityIcon p={p} />,
                }))}
              />
            )}
          </Field>
          <Field label="Termin" error={err?.fieldErrors.dueDate}>
            {(id) => (
              <>
                <DatePicker id={id} className={selectCls} value={dueDate} onChange={setDueDate} />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {QUICK.map(([l, o]) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setDueDate(day(o))}
                      aria-pressed={dueDate === day(o)}
                      className={cx(
                        'cursor-pointer rounded-full border px-2 py-0.5 text-xs transition',
                        dueDate === day(o)
                          ? 'border-blue bg-bluebg text-blue'
                          : 'border-line text-sub hover:bg-hover hover:text-ink',
                      )}
                    >
                      {l}
                    </button>
                  ))}
                  {dueDate ? (
                    <button
                      type="button"
                      onClick={() => setDueDate('')}
                      className="cursor-pointer rounded-full px-2 py-0.5 text-xs text-sub hover:bg-hover"
                    >
                      Wyczyść
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </Field>
        </div>
      }
      footerNote={
        <span className="inline-flex items-center gap-1">
          <Kbd>⌘/Ctrl</Kbd>
          <Kbd>↵</Kbd> utworzy zadanie · <Kbd>Esc</Kbd> zamknie bez zapisu
        </span>
      }
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="create-task" busy={create.isPending}>
            Utwórz zadanie
          </Button>
        </>
      }
    >
      <form
        id="create-task"
        onSubmit={submit}
        noValidate
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
      >
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <Field label="Tytuł *" error={err?.fieldErrors.title}>
          {(id, d) => (
            <Input
              id={id}
              autoFocus
              required
              placeholder="Co trzeba zrobić?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={!!err?.fieldErrors.title}
              aria-describedby={d}
              className="text-[15px] font-medium"
            />
          )}
        </Field>
        <Field
          label="Opis"
          hint="Markdown: listy, **pogrubienie**, `kod`, linki. Wspomnij osobę w komentarzu po utworzeniu."
        >
          {(id, d) => (
            <textarea
              id={id}
              rows={9}
              value={description}
              placeholder={'Kontekst, kryteria ukończenia, linki…\n\n- [ ] pierwszy krok\n- [ ] drugi krok'}
              onChange={(e) => setDescription(e.target.value)}
              aria-describedby={d}
              className="w-full resize-y rounded-[3px] border-2 border-line bg-bg p-2 text-[14px] leading-relaxed outline-none focus:border-blue"
            />
          )}
        </Field>
        <Field
          label="Etykiety"
          hint="Oddziel przecinkami. Nowe etykiety powstaną automatycznie."
          error={err?.fieldErrors.labels}
        >
          {(id, d) => (
            <>
              <Input
                id={id}
                value={labels}
                placeholder="frontend, pilne"
                onChange={(e) => setLabels(e.target.value)}
                aria-describedby={d}
              />
              {labelList.length ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {labelList.map((l) => (
                    <span key={l} className="rounded-full bg-soft px-2 py-0.5 text-xs font-medium">
                      {l}
                    </span>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </Field>
      </form>
    </Modal>
  );
}

function TitleField({ task, disabled }: { task: TaskDetailDto; disabled: boolean }) {
  const update = useUpdateTask();
  const [v, setV] = useState(task.title);
  useEffect(() => setV(task.title), [task.title]);
  const save = () => {
    const t = v.trim();
    if (!t) return setV(task.title);
    if (t !== task.title) update.mutate({ key: task.key, title: t });
  };
  return (
    <textarea
      aria-label="Tytuł zadania"
      value={v}
      disabled={disabled}
      rows={1}
      onChange={(e) => setV(e.target.value.replace(/\n/g, ''))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
        if (e.key === 'Escape') setV(task.title);
      }}
      className="-mx-2 mb-2 field-sizing-content w-[calc(100%+16px)] resize-none rounded-[3px] bg-transparent px-2 py-1 text-[22px] leading-tight font-semibold outline-none hover:bg-soft focus:bg-bg focus:ring-2 focus:ring-blue disabled:hover:bg-transparent"
    />
  );
}

function Subtasks({ task, disabled }: { task: TaskDetailDto; disabled: boolean }) {
  const openTask = useOpenTask();
  const create = useCreateTask();
  const [title, setTitle] = useState('');
  const add = () => {
    const t = title.trim();
    if (!t) return;
    create.mutate(
      { title: t, parentKey: task.key, projectKey: task.project?.key ?? null },
      { onSuccess: () => setTitle('') },
    );
  };
  const { total, done } = task.subtasks;
  return (
    <div>
      {total ? (
        <div className="mb-2 flex items-center gap-2 text-xs text-sub">
          <span
            role="progressbar"
            aria-label="Postęp podzadań"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-soft"
          >
            <span className="block h-full bg-green" style={{ width: `${(done / total) * 100}%` }} />
          </span>
          {done}/{total} gotowe
        </div>
      ) : null}
      {task.subtaskList.length ? (
        <ul className="mb-2 rounded border border-line">
          {task.subtaskList.map((st) => (
            <li key={st.key} className="border-b border-line last:border-0">
              <button
                type="button"
                onClick={() => openTask(st.key)}
                className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-left hover:bg-soft"
              >
                <span className="text-xs font-medium whitespace-nowrap text-sub">{st.key}</span>
                <span className={`min-w-0 flex-1 truncate ${st.status === 'done' ? 'line-through' : ''}`}>
                  {st.title}
                </span>
                <StatusLozenge status={st.status} />
                <PersonAvatar p={st.assignee} size={20} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {disabled ? (
        task.subtaskList.length ? null : (
          <p className="text-sm text-sub">Brak podzadań.</p>
        )
      ) : (
        <div className="flex gap-2">
          <Input
            aria-label="Tytuł nowego podzadania"
            placeholder="Dodaj podzadanie"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            className="h-8 text-sm"
          />
          <Button busy={create.isPending} disabled={!title.trim()} onClick={add}>
            Dodaj
          </Button>
        </div>
      )}
      {create.error ? <p className="mt-1 text-xs text-red">{create.error.message}</p> : null}
    </div>
  );
}

/** Pola szczegółów zadania (osoba, priorytet, termin…): panel boczny na desktopie, karta na telefonie. */
function TaskDetailsList({
  t,
  canWrite,
  set,
}: {
  t: TaskDetailDto;
  canWrite: boolean;
  set: (b: Parameters<ReturnType<typeof useUpdateTask>['mutate']>[0]) => void;
}) {
  return (
    <>
      <SectionLabel>Szczegóły</SectionLabel>
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
        <dt className="text-sub">Osoba</dt>
        <dd>
          <PrincipalSelect
            value={t.assignee?.id ?? null}
            disabled={!canWrite}
            onChange={(assigneeId) => set({ key: t.key, assigneeId })}
          />
        </dd>
        <dt className="text-sub">Priorytet</dt>
        <dd>
          <PrioritySelect
            value={t.priority}
            disabled={!canWrite}
            onChange={(priority) => set({ key: t.key, priority })}
          />
        </dd>
        <dt className="text-sub">Termin</dt>
        <dd>
          <DatePicker
            variant="inline"
            aria-label="Termin"
            placeholder="Brak terminu"
            value={t.dueDate ?? ''}
            disabled={!canWrite}
            onChange={(d) => set({ key: t.key, dueDate: d || null })}
          />
        </dd>
        <dt className="text-sub">Etykiety</dt>
        <dd>
          <LabelsEditor
            value={t.labels}
            disabled={!canWrite}
            onChange={(labels) => set({ key: t.key, labels })}
          />
        </dd>
        {t.parent ? (
          <>
            <dt className="text-sub">Nadrzędne</dt>
            <dd className="flex items-center gap-1 px-1.5">
              <span className="truncate">{t.parent.key}</span>
              {canWrite ? (
                <Button
                  variant="subtle"
                  className="h-6 px-1.5 text-xs"
                  onClick={() => set({ key: t.key, parentKey: null })}
                >
                  Odłącz
                </Button>
              ) : null}
            </dd>
          </>
        ) : null}
        <dt className="text-sub">Projekt</dt>
        <dd className="truncate px-1.5">
          {t.project ? `${t.project.key} · ${t.project.name}` : 'Bez projektu'}
        </dd>
        <dt className="text-sub">Utworzył(a)</dt>
        <dd className="px-1.5">
          <Person p={t.createdBy} size={20} />
        </dd>
      </dl>
      <p className="mt-4 text-xs text-sub">
        Utworzono {ago(t.createdAt)}
        <br />
        Zmieniono {ago(t.updatedAt)}
        {t.updatedBy ? ` · ${t.updatedBy.name}` : ''}
      </p>
    </>
  );
}

function TaskDrawer() {
  const params = useSearchParams();
  const key = params.get('task');
  const openTask = useOpenTask();
  const q = useTask(key);
  const update = useUpdateTask();
  const del = useDelete();
  const canWrite = useCanWrite();
  const t = q.data;
  const canDelete = useCanDelete({ createdBy: t?.createdBy?.id, leadId: t?.projectLeadId });
  const [confirm, setConfirm] = useState(false);
  const close = () => openTask(null);
  useEffect(() => {
    if (!key) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role=dialog][data-state=open]')) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: zamknij potwierdzenie po zmianie zadania
  useEffect(() => setConfirm(false), [key]);
  if (!key) return null;
  const set = (b: Parameters<typeof update.mutate>[0]) => update.mutate(b);
  return (
    <>
      <button
        type="button"
        aria-label="Zamknij szczegóły zadania"
        onClick={close}
        className="fixed inset-0 z-20 cursor-default bg-black/10"
      />
      <aside
        role="dialog"
        aria-label={t ? `${t.key} ${t.title}` : 'Szczegóły zadania'}
        className="fixed inset-y-0 right-0 z-20 flex w-[min(760px,100%)] flex-col bg-bg shadow-[-8px_0_24px_rgba(9,30,66,.18)] max-md:z-30"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 max-md:min-h-[52px] max-md:px-1 max-md:py-1">
          <button
            type="button"
            aria-label="Wróć"
            onClick={close}
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded md:hidden"
          >
            <svg viewBox="0 0 16 16" width={20} height={20} aria-hidden>
              <path
                d="M10 3 5 8l5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
              />
            </svg>
          </button>
          <span className="min-w-0 truncate text-[13px] text-sub">
            {t?.project ? (
              <Link href={`/projects/${t.project.key}`} className="hover:underline">
                {t.project.name}
              </Link>
            ) : (
              'Bez projektu'
            )}{' '}
            / <span className="font-medium">{key}</span>
          </span>
          <span className="flex-1" />
          {t ? <AskAgentButton type="task" objectKey={t.key} /> : null}
          {t ? <HistoryButton type="task" objectKey={t.key} className="h-8" /> : null}
          {t && canDelete ? (
            confirm ? (
              <>
                <span className="text-xs text-sub">Przenieść do kosza?</span>
                <Button
                  variant="danger"
                  busy={del.isPending}
                  onClick={() => del.mutate(`/tasks/${t.key}`, { onSuccess: close })}
                >
                  Usuń
                </Button>
                <Button variant="subtle" onClick={() => setConfirm(false)}>
                  Nie
                </Button>
              </>
            ) : (
              <Button variant="subtle" onClick={() => setConfirm(true)}>
                Usuń
              </Button>
            )
          ) : null}
          <Button variant="subtle" aria-label="Zamknij" className="max-md:hidden" onClick={close}>
            ✕
          </Button>
        </div>
        {q.isPending ? (
          <p className="flex items-center gap-2 p-6 text-sub">
            <Spinner /> Ładowanie zadania…
          </p>
        ) : q.error ? (
          <div className="p-6">
            <Alert>{q.error.message}</Alert>
          </div>
        ) : t ? (
          <div className="grid flex-1 grid-cols-1 gap-6 overflow-auto px-5 py-4 max-md:px-4 max-md:pb-[calc(24px+env(safe-area-inset-bottom))] md:grid-cols-[minmax(0,1fr)_240px]">
            <div className="min-w-0">
              {t.pendingProposals ? (
                <Alert tone="amber">
                  Agent zaproponował zmiany w tym zadaniu ({t.pendingProposals}).{' '}
                  <Link href="/proposals" className="font-medium text-blue hover:underline">
                    Przejrzyj propozycje
                  </Link>
                </Alert>
              ) : null}
              {t.parent ? (
                <button
                  type="button"
                  onClick={() => openTask(t.parent!.key)}
                  className="mb-1 flex max-w-full cursor-pointer items-center gap-1 text-[13px] text-sub hover:text-blue hover:underline"
                >
                  ↑ <span className="font-medium">{t.parent.key}</span>
                  <span className="truncate">{t.parent.title}</span>
                </button>
              ) : null}
              <TitleField task={t} disabled={!canWrite} />
              <div className="md:hidden">
                <StatusSelect
                  value={t.status}
                  disabled={!canWrite}
                  onChange={(status) => set({ key: t.key, status })}
                />
                <details open className="group mt-4 rounded-lg border border-line text-[13px]">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center px-3 text-sm font-semibold">
                    <span className="flex-1">Szczegóły</span>
                    <span aria-hidden className="text-sub transition group-open:rotate-180">
                      ▾
                    </span>
                  </summary>
                  <div className="border-t border-line px-3 pb-3 [&>h3:first-child]:sr-only">
                    <TaskDetailsList t={t} canWrite={canWrite} set={set} />
                  </div>
                </details>
              </div>
              <SectionLabel>Opis</SectionLabel>
              <MdField
                key={t.key}
                value={t.description}
                disabled={!canWrite}
                onSave={(description) => update.mutateAsync({ key: t.key, description })}
              />
              {t.parent ? null : (
                <>
                  <SectionLabel>Podzadania ({t.subtasks.total})</SectionLabel>
                  <Subtasks task={t} disabled={!canWrite} />
                </>
              )}
              <SectionLabel>Załączniki ({t.attachments.length})</SectionLabel>
              <Attachments ownerType="task" ownerKey={t.key} items={t.attachments} leadId={t.projectLeadId} />
              {update.error ? <p className="mt-3 text-sm text-red">{update.error.message}</p> : null}
              <SectionLabel>Komentarze ({t.comments})</SectionLabel>
              <Comments target={{ type: 'task', key: t.key }} />
            </div>
            <div className="text-[13px] max-md:hidden">
              <StatusSelect
                value={t.status}
                disabled={!canWrite}
                onChange={(status) => set({ key: t.key, status })}
              />
              <div className="max-md:hidden">
                <TaskDetailsList t={t} canWrite={canWrite} set={set} />
              </div>
            </div>
          </div>
        ) : null}
      </aside>
    </>
  );
}
