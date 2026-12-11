'use client';

import {
  positionBetween,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  type TaskDto,
  type TaskStatus,
} from '@ap/shared';
import {
  closestCorners,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { keys, type TaskFilters, useUpdateTask } from '@/lib/queries';
import { LabelList } from './labels';
import { useOpenTask, useTaskUi } from './task-ui';
import { cx, Lozenge } from './ui';
import { DueDate, PersonAvatar, PriorityIcon, useCanWrite } from './work';

type Cols = Record<TaskStatus, TaskDto[]>;
const group = (list: TaskDto[]): Cols => {
  const c = Object.fromEntries(TASK_STATUSES.map((s) => [s, [] as TaskDto[]])) as Cols;
  for (const t of [...list].sort((a, b) => a.position - b.position)) c[t.status].push(t);
  return c;
};

function Card({ t, overlay }: { t: TaskDto; overlay?: boolean }) {
  return (
    <div
      className={cx(
        'rounded bg-bg p-2.5 shadow-[0_1px_1px_rgba(9,30,66,.25),0_0_1px_rgba(9,30,66,.31)]',
        overlay ? 'rotate-2 cursor-grabbing shadow-lg' : 'cursor-pointer hover:bg-soft',
      )}
    >
      <p className="mb-2 break-words">{t.title}</p>
      {t.labels.length ? (
        <div className="mb-2">
          <LabelList labels={t.labels} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-sub">
        <PriorityIcon p={t.priority} />
        <span className={cx('font-medium whitespace-nowrap', t.status === 'done' && 'line-through')}>
          {t.key}
        </span>
        {t.createdBy?.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
        {t.attachmentCount ? <span title="Załączniki">📎{t.attachmentCount}</span> : null}
        {t.subtasks.total ? (
          <span title="Podzadania gotowe / wszystkie" className="whitespace-nowrap">
            ☑ {t.subtasks.done}/{t.subtasks.total}
          </span>
        ) : null}
        {t.comments ? (
          <span title="Komentarze" className="whitespace-nowrap">
            💬 {t.comments}
          </span>
        ) : null}
        {t.dueDate ? <DueDate date={t.dueDate} done={t.status === 'done'} short /> : null}
        <span className="flex-1" />
        <PersonAvatar p={t.assignee} size={24} />
      </div>
    </div>
  );
}

function SortableCard({ t, onOpen, disabled }: { t: TaskDto; onOpen: () => void; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: t.key,
    disabled,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('mb-2 list-none', isDragging && 'opacity-40')}
    >
      {/* Rola przycisku na elemencie wewnątrz <li>: lista zawiera wyłącznie elementy listy (WCAG 1.3.1). */}
      {/* biome-ignore lint/a11y/useSemanticElements: karta przeciągana przez dnd-kit, <button> nie może zawierać układu karty */}
      <div
        {...attributes}
        role="button"
        tabIndex={attributes.tabIndex}
        {...listeners}
        aria-roledescription="karta zadania"
        aria-label={`${t.key}: ${t.title}`}
        onClick={onOpen}
        onKeyDown={(e) => {
          listeners?.onKeyDown?.(e);
          if (e.key === 'Enter' && !e.defaultPrevented) onOpen();
        }}
        className="rounded outline-offset-2"
      >
        <Card t={t} />
      </div>
    </li>
  );
}

function Lane({
  status,
  items,
  children,
  onCreate,
}: {
  status: TaskStatus;
  items: TaskDto[];
  children: React.ReactNode;
  onCreate?: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      id={`lane-${status}`}
      aria-label={TASK_STATUS_LABELS[status]}
      className={cx(
        'flex min-h-[360px] flex-col rounded-md p-2 max-md:snap-start max-md:scroll-ml-4',
        isOver ? 'bg-bluebg' : 'bg-side',
      )}
    >
      <h3 className="mx-1.5 mt-1 mb-2.5 flex gap-1.5 text-xs font-semibold text-sub uppercase">
        {TASK_STATUS_LABELS[status]} <span>{items.length}</span>
      </h3>
      <SortableContext id={status} items={items.map((t) => t.key)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="min-h-10 flex-1">
          {children}
        </ul>
      </SortableContext>
      {onCreate ? (
        <button
          type="button"
          onClick={onCreate}
          className="w-full cursor-pointer rounded-[3px] p-2 text-left text-sub hover:bg-hover max-md:min-h-11"
        >
          + Utwórz zadanie
        </button>
      ) : null}
    </section>
  );
}

export function Board({
  tasks,
  filters,
  projectKey,
}: {
  tasks: TaskDto[];
  filters: TaskFilters;
  projectKey: string;
}) {
  const qc = useQueryClient();
  const update = useUpdateTask();
  const openTask = useOpenTask();
  const { openCreate } = useTaskUi();
  const canWrite = useCanWrite();
  const [cols, setCols] = useState<Cols>(() => group(tasks));
  const [active, setActive] = useState<TaskDto | null>(null);
  const byKey = useMemo(() => new Map(tasks.map((t) => [t.key, t])), [tasks]);
  // Dane z serwera nadpisują lokalny układ, ale nie w trakcie przeciągania.
  useEffect(() => {
    if (!active) setCols(group(tasks));
  }, [tasks, active]);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Na ekranie dotykowym kartę podnosi przytrzymanie, żeby zwykłe przesunięcie przewijało tablicę.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const colOf = (id: string, c: Cols = cols): TaskStatus | undefined =>
    (TASK_STATUSES as readonly string[]).includes(id)
      ? (id as TaskStatus)
      : TASK_STATUSES.find((s) => c[s].some((t) => t.key === id));

  const label = (id: string) => TASK_STATUS_LABELS[id as TaskStatus] ?? id;
  const onStart = (e: DragStartEvent) => setActive(byKey.get(String(e.active.id)) ?? null);
  const onOver = ({ active: a, over }: DragOverEvent) => {
    if (!over) return;
    const from = colOf(String(a.id));
    const to = colOf(String(over.id));
    if (!from || !to || from === to) return;
    setCols((c) => {
      const item = c[from].find((t) => t.key === a.id);
      if (!item) return c;
      const dest = c[to].filter((t) => t.key !== a.id);
      const idx = dest.findIndex((t) => t.key === over.id);
      dest.splice(idx < 0 ? dest.length : idx, 0, { ...item, status: to });
      return { ...c, [from]: c[from].filter((t) => t.key !== a.id), [to]: dest };
    });
  };
  const onEnd = ({ active: a, over }: DragEndEvent) => {
    setActive(null);
    const id = String(a.id);
    const orig = byKey.get(id);
    const col = colOf(id);
    if (!over || !orig || !col) return setCols(group(tasks));
    let list = cols[col];
    const from = list.findIndex((t) => t.key === id);
    const overIdx = list.findIndex((t) => t.key === over.id);
    if (overIdx >= 0 && overIdx !== from) {
      list = [...list];
      const [m] = list.splice(from, 1);
      list.splice(overIdx, 0, m!);
    }
    const i = list.findIndex((t) => t.key === id);
    const position = positionBetween(list[i - 1]?.position, list[i + 1]?.position);
    const next = { ...cols, [col]: list.map((t) => (t.key === id ? { ...t, status: col, position } : t)) };
    setCols(next);
    if (col === orig.status && position === orig.position) return;
    // Optymistycznie: lista tablicy od razu z nowym statusem i pozycją.
    qc.setQueryData<TaskDto[]>(keys.tasks(filters), (old) =>
      old?.map((t) => (t.key === id ? { ...t, status: col, position } : t)),
    );
    update.mutate(
      { key: id, position, ...(col !== orig.status ? { status: col } : {}) },
      { onError: () => qc.invalidateQueries({ queryKey: keys.tasks(filters) }) },
    );
  };

  return (
    <>
      {update.error ? <p className="mb-2 text-sm text-red">{update.error.message}</p> : null}
      <DndContext
        sensors={canWrite ? sensors : []}
        collisionDetection={closestCorners}
        onDragStart={onStart}
        onDragOver={onOver}
        onDragEnd={onEnd}
        onDragCancel={() => {
          setActive(null);
          setCols(group(tasks));
        }}
        accessibility={{
          announcements: {
            onDragStart: ({ active: a }) => `Podniesiono ${a.id}.`,
            onDragOver: ({ active: a, over }) =>
              over ? `${a.id} nad: ${label(String(over.id))}.` : `${a.id} poza tablicą.`,
            onDragEnd: ({ active: a, over }) =>
              over
                ? `Upuszczono ${a.id} w kolumnie ${label(colOf(String(a.id)) ?? '')}.`
                : `Upuszczono ${a.id}.`,
            onDragCancel: ({ active: a }) => `Anulowano przenoszenie ${a.id}.`,
          },
          screenReaderInstructions: {
            draggable: 'Spacja podnosi kartę, strzałki przesuwają, spacja upuszcza, Escape anuluje.',
          },
        }}
      >
        <nav aria-label="Kolumny tablicy" className="-mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4 md:hidden">
          {TASK_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() =>
                document
                  .getElementById(`lane-${s}`)
                  ?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' })
              }
              className="h-9 shrink-0 cursor-pointer rounded-full border border-line px-3 text-[13px] font-medium whitespace-nowrap"
            >
              {TASK_STATUS_LABELS[s]} <span className="text-sub">{cols[s].length}</span>
            </button>
          ))}
        </nav>
        <div className="grid grid-flow-col auto-cols-[minmax(240px,1fr)] items-start gap-2.5 overflow-x-auto pb-2 max-md:-mx-4 max-md:snap-x max-md:snap-mandatory max-md:auto-cols-[calc(100vw-56px)] max-md:px-4">
          {TASK_STATUSES.map((s) => (
            <Lane
              key={s}
              status={s}
              items={cols[s]}
              onCreate={canWrite ? () => openCreate({ projectKey, status: s }) : undefined}
            >
              {cols[s].map((t) => (
                <SortableCard key={t.key} t={t} disabled={!canWrite} onOpen={() => openTask(t.key)} />
              ))}
            </Lane>
          ))}
        </div>
        <DragOverlay>{active ? <Card t={active} overlay /> : null}</DragOverlay>
      </DndContext>
    </>
  );
}
