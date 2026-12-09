'use client';

import type { TaskDetailDto, TaskPriority, TaskStatus } from '@ap/shared';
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
import { Comments } from './comments';
import { HistoryButton } from './history';
import { LabelsEditor } from './labels';
import { Alert, Button, Field, Input, Modal, Select, Spinner } from './ui';
import {
  Attachments,
  ago,
  MdField,
  Person,
  PersonAvatar,
  PrincipalSelect,
  PrioritySelect,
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
  return (
    <Modal
      open={!!defaults}
      onOpenChange={(o) => !o && onClose()}
      title="Utwórz zadanie"
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="create-task" busy={create.isPending}>
            Utwórz
          </Button>
        </>
      }
    >
      <form id="create-task" onSubmit={submit} noValidate>
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <Field label="Tytuł *" error={err?.fieldErrors.title}>
          {(id, d) => (
            <Input
              id={id}
              autoFocus
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={!!err?.fieldErrors.title}
              aria-describedby={d}
            />
          )}
        </Field>
        <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
          <Field label="Projekt" hint="Zadanie może istnieć bez projektu.">
            {(id, d) => (
              <Select
                id={id}
                value={projectKey}
                onChange={(e) => setProjectKey(e.target.value)}
                aria-describedby={d}
              >
                <option value="">Bez projektu</option>
                {projects.data
                  ?.filter((p) => p.status === 'active')
                  .map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.key} · {p.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
          <Field label="Osoba przypisana">
            {(id) => (
              <span id={id}>
                <PrincipalSelect
                  value={assigneeId}
                  onChange={setAssigneeId}
                  className="h-10 w-full rounded-[3px] border-2 border-line bg-bg px-2 text-base"
                />
              </span>
            )}
          </Field>
          <Field label="Status">
            {(id) => (
              <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
                <option value="todo">Do zrobienia</option>
                <option value="in_progress">W toku</option>
                <option value="in_review">Do przeglądu</option>
                <option value="done">Gotowe</option>
              </Select>
            )}
          </Field>
          <Field label="Priorytet">
            {(id) => (
              <Select id={id} value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                <option value="high">Wysoki</option>
                <option value="medium">Średni</option>
                <option value="low">Niski</option>
              </Select>
            )}
          </Field>
          <Field label="Termin" error={err?.fieldErrors.dueDate}>
            {(id) => (
              <Input id={id} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            )}
          </Field>
        </div>
        <Field
          label="Etykiety"
          hint="Oddziel przecinkami, np. frontend, pilne."
          error={err?.fieldErrors.labels}
        >
          {(id, d) => (
            <Input id={id} value={labels} onChange={(e) => setLabels(e.target.value)} aria-describedby={d} />
          )}
        </Field>
        <Field label="Opis" hint="Obsługuje markdown.">
          {(id, d) => (
            <textarea
              id={id}
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-describedby={d}
              className="w-full rounded-[3px] border-2 border-line bg-bg p-2 text-base outline-none focus:border-blue"
            />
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
        className="fixed inset-y-0 right-0 z-20 flex w-[min(760px,100%)] flex-col bg-bg shadow-[-8px_0_24px_rgba(9,30,66,.18)]"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <span className="truncate text-[13px] text-sub">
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
          <Button variant="subtle" aria-label="Zamknij" onClick={close}>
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
          <div className="grid flex-1 grid-cols-1 gap-6 overflow-auto px-5 py-4 md:grid-cols-[minmax(0,1fr)_240px]">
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
            <div className="text-[13px]">
              <StatusSelect
                value={t.status}
                disabled={!canWrite}
                onChange={(status) => set({ key: t.key, status })}
              />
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
                  <input
                    type="date"
                    aria-label="Termin"
                    value={t.dueDate ?? ''}
                    disabled={!canWrite}
                    onChange={(e) => set({ key: t.key, dueDate: e.target.value || null })}
                    className="h-8 w-full rounded-[3px] bg-transparent px-1.5 hover:bg-hover"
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
            </div>
          </div>
        ) : null}
      </aside>
    </>
  );
}
