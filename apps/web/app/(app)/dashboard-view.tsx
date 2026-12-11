'use client';

import {
  type ChangeRequestDto,
  type DashboardAgentDto,
  type DashboardChangeDto,
  type DashboardDto,
  type DashboardProjectDto,
  type NotificationDto,
  objectHref,
  type TaskDto,
  type TaskStatus,
} from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { describeEvent, EventObjectLink } from '@/components/events';
import { useOpenTask, useTaskUi } from '@/components/task-ui';
import { Alert, Button, cx, Lozenge, plural } from '@/components/ui';
import { ago, PersonAvatar, PriorityIcon, StatusLozenge, useCanWrite, useMe } from '@/components/work';
import { api } from '@/lib/api';
import { useDecideProposal, useMarkRead } from '@/lib/collab';
import { useUpdateTask } from '@/lib/queries';

/*
 * Pulpit „Mój dzień” (mockup zaakceptowany w artefakcie „Dashboard Mój dzień — propozycja”).
 * Kolejność: co jest pilne (terminy), co czeka na moją decyzję, co się zmieniło, kontekst projektów.
 */

const useDashboard = () =>
  useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardDto>('/dashboard'),
    refetchInterval: 5 * 60_000,
  });

// ---------- Daty ----------

const dayMs = 86_400_000;
const parse = (d: string) => new Date(`${d}T00:00:00Z`).getTime();
const diffDays = (d: string, today: string) => Math.round((parse(d) - parse(today)) / dayMs);
const weekday = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', timeZone: 'UTC' });
const dayMonth = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
const clock = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });

function dueLabel(d: string, today: string): string {
  const n = diffDays(d, today);
  if (n === 0) return 'dziś';
  if (n === 1) return 'jutro';
  if (n === -1) return 'wczoraj';
  if (n < 0) return `${-n} dni temu`;
  return `${weekday.format(parse(d))} ${dayMonth.format(parse(d))}`;
}

/** Godzina dla dzisiejszych zmian, inaczej „wczoraj, 18:20” albo data. */
function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / dayMs);
  if (days === 0) return clock.format(d);
  if (days === 1) return `wczoraj, ${clock.format(d)}`;
  return d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' });
}

// ---------- Wspólne ----------

function Section({
  id,
  title,
  action,
  children,
  className,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cx('rounded-md border border-line', className)}>
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3.5 pb-2">
        <h2 id={id} className="flex-1 text-base font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { v: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="inline-flex rounded-[3px] bg-soft p-0.5">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={value === o.v}
          onClick={() => onChange(o.v)}
          className={cx(
            'h-7 cursor-pointer rounded-[3px] px-3 text-[13px] font-medium',
            value === o.v ? 'bg-bg text-blue shadow-sm' : 'text-sub hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

// ---------- Pasek terminów ----------

type DayFilter = 'overdue' | string | null;
const DOTS = ['a', 'b', 'c', 'd'];

function Ribbon({
  d,
  overdue,
  value,
  onChange,
}: {
  d: DashboardDto;
  overdue: number;
  value: DayFilter;
  onChange: (v: DayFilter) => void;
}) {
  const cell = (on: boolean) =>
    cx(
      'flex cursor-pointer flex-col items-start gap-1 border-line px-3 pt-2.5 pb-3 text-left hover:bg-hover',
      on ? 'bg-bluebg shadow-[inset_0_-2px_0_var(--blue)]' : 'bg-bg',
    );
  return (
    <section
      aria-label="Terminy w najbliższych dniach"
      className="grid auto-cols-[minmax(76px,1fr)] grid-flow-col divide-x divide-line overflow-x-auto rounded-md border border-line"
    >
      <button
        type="button"
        aria-pressed={value === 'overdue'}
        onClick={() => onChange(value === 'overdue' ? null : 'overdue')}
        className={cell(value === 'overdue')}
      >
        <span className={cx('text-xs font-medium', overdue ? 'text-red' : 'text-sub')}>Zaległe</span>
        <span className={cx('text-lg leading-7 font-semibold', overdue > 0 && 'text-red')}>{overdue}</span>
        <span className="text-xs text-sub">{overdue ? 'do nadrobienia' : 'nic zaległego'}</span>
      </button>
      {d.days.map((day, i) => {
        const on = value === day.date;
        const weekend = [0, 6].includes(new Date(parse(day.date)).getUTCDay());
        return (
          <button
            key={day.date}
            type="button"
            aria-pressed={on}
            aria-label={`${longDate.format(parse(day.date))}: ${plural(day.due, ['termin', 'terminy', 'terminów'])}`}
            onClick={() => onChange(on ? null : day.date)}
            className={cx(cell(on), weekend && !on && 'bg-side')}
          >
            <span className="text-xs font-medium text-sub">{weekday.format(parse(day.date))}</span>
            <span
              className={cx(
                'text-lg leading-7 font-semibold',
                i === 0 && 'min-w-7 rounded-full bg-blue text-center text-on-accent',
              )}
            >
              {new Date(parse(day.date)).getUTCDate()}
            </span>
            <span className="flex h-1.5 items-center gap-[3px]" aria-hidden>
              {DOTS.slice(0, Math.min(day.due, 4)).map((k) => (
                <span key={k} className="size-1.5 rounded-full bg-blue" />
              ))}
            </span>
            <span className="text-xs text-sub">
              {i === 0 ? 'dziś' : day.due ? plural(day.due, ['termin', 'terminy', 'terminów']) : ' '}
            </span>
          </button>
        );
      })}
    </section>
  );
}

// ---------- Do zrobienia ----------

type Tab = 'today' | 'week' | 'review';
type Completed = Record<string, { task: TaskDto; prev: TaskStatus }>;

function TaskRow({
  t,
  today,
  done,
  onToggle,
  busy,
}: {
  t: TaskDto;
  today: string;
  done: boolean;
  onToggle: (() => void) | null;
  busy: boolean;
}) {
  const openTask = useOpenTask();
  const overdue = !done && !!t.dueDate && t.dueDate < today;
  return (
    <li className="flex items-center gap-3 px-4 py-1.5 hover:bg-side max-md:py-3">
      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          disabled={busy}
          aria-pressed={done}
          aria-label={done ? `Przywróć ${t.key}` : `Oznacz ${t.key} jako zrobione`}
          className={cx(
            'grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-full border-[1.5px] disabled:opacity-50 max-md:size-[22px]',
            done ? 'border-green bg-green text-on-accent' : 'border-sub text-transparent hover:text-sub',
          )}
        >
          <svg viewBox="0 0 12 12" width={10} height={10} aria-hidden>
            <path d="m2.5 6.5 2.5 2.5 4.5-5.5" fill="none" stroke="currentColor" strokeWidth={2} />
          </svg>
        </button>
      ) : null}
      <span className="contents max-md:hidden">
        <PriorityIcon p={t.priority} />
        <span className="w-[68px] shrink-0 font-mono text-xs text-sub">{t.key}</span>
      </span>
      <div className="min-w-0 flex-1 md:contents">
        <button
          type="button"
          onClick={() => openTask(t.key)}
          className={cx(
            'min-w-0 flex-1 cursor-pointer truncate text-left hover:underline max-md:block max-md:w-full max-md:font-medium',
            done && 'text-sub line-through',
          )}
        >
          {t.title}
        </button>
        <div className="mt-1 flex items-center gap-2 text-xs text-sub md:hidden">
          <PriorityIcon p={t.priority} />
          <span className="font-mono">{t.key}</span>
          <StatusLozenge status={done ? 'done' : t.status} />
        </div>
      </div>
      <span className="hidden md:inline">
        <StatusLozenge status={done ? 'done' : t.status} />
      </span>
      <span
        className={cx(
          'w-[74px] shrink-0 text-right text-xs whitespace-nowrap',
          overdue ? 'font-semibold text-red' : 'text-sub',
        )}
      >
        {t.dueDate ? dueLabel(t.dueDate, today) : ''}
        {overdue ? <span className="sr-only"> (po terminie)</span> : null}
      </span>
    </li>
  );
}

function Todo({ d, day, onClearDay }: { d: DashboardDto; day: DayFilter; onClearDay: () => void }) {
  const me = useMe();
  const canWrite = useCanWrite();
  const update = useUpdateTask();
  const [tab, setTab] = useState<Tab>('today');
  const [completed, setCompleted] = useState<Completed>({});

  // Odhaczone zadania zostają na liście do końca wizyty (z możliwością cofnięcia), choć serwer już ich nie zwraca.
  const all = [
    ...d.tasks.filter((t) => !completed[t.key]),
    ...Object.values(completed).map((c) => c.task),
  ].sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.key.localeCompare(b.key));
  const mine = all.filter((t) => t.assignee?.id === me.id && t.dueDate);
  const review = all.filter((t) => t.status === 'in_review');
  const overdueList = mine.filter((t) => t.dueDate! < d.today);
  const todayList = mine.filter((t) => t.dueDate === d.today);

  const toggle = (t: TaskDto) => {
    const c = completed[t.key];
    if (c) {
      update.mutate(
        { key: t.key, status: c.prev },
        {
          onSuccess: () =>
            setCompleted(({ [t.key]: _, ...rest }) => {
              return rest;
            }),
        },
      );
    } else {
      update.mutate(
        { key: t.key, status: 'done' },
        { onSuccess: () => setCompleted((s) => ({ ...s, [t.key]: { task: t, prev: t.status } })) },
      );
    }
  };

  let groups: { label: string; tone?: 'red'; items: TaskDto[] }[];
  let empty: string;
  if (day) {
    const items = day === 'overdue' ? overdueList : mine.filter((t) => t.dueDate === day);
    groups = [{ label: day === 'overdue' ? 'Zaległe' : 'Termin w tym dniu', items }];
    empty = day === 'overdue' ? 'Nic zaległego.' : 'Brak Twoich zadań z terminem w tym dniu.';
  } else if (tab === 'today') {
    groups = [
      { label: 'Zaległe', tone: 'red', items: overdueList },
      { label: 'Dziś', items: todayList },
    ];
    const next = mine.find((t) => t.dueDate! > d.today);
    empty = next
      ? `Na dziś nie ma więcej zadań. Najbliższy termin: ${dueLabel(next.dueDate!, d.today)}, ${next.key}.`
      : 'Na dziś nie ma więcej zadań.';
  } else if (tab === 'week') {
    groups = [{ label: 'Najbliższe 7 dni, według terminu', items: mine }];
    empty = 'Brak Twoich zadań z terminem w najbliższych 7 dniach.';
  } else {
    groups = [{ label: 'Czekają na przegląd: Twoje i z projektów, które prowadzisz', items: review }];
    empty = 'Nic nie czeka na przegląd.';
  }
  const visible = groups.filter((g) => g.items.length);
  const dayLabel =
    day === 'overdue' ? 'zaległe' : day ? `${weekday.format(parse(day))} ${dayMonth.format(parse(day))}` : '';
  const tabs: { v: Tab; label: string; n: number }[] = [
    { v: 'today', label: 'Na dziś', n: overdueList.length + todayList.length },
    { v: 'week', label: 'Ten tydzień', n: mine.length },
    { v: 'review', label: 'Do przeglądu', n: review.length },
  ];

  return (
    <Section
      id="dash-todo"
      title="Do zrobienia"
      action={
        <Link href="/tasks?assignee=me" className="text-[13px] text-blue hover:underline">
          Wszystkie moje zadania
        </Link>
      }
    >
      <div
        role="tablist"
        aria-label="Zakres zadań"
        className="flex flex-wrap gap-1 border-b border-line px-3 max-md:flex-nowrap max-md:overflow-x-auto"
      >
        {tabs.map((x) => {
          const on = !day && tab === x.v;
          return (
            <button
              key={x.v}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                setTab(x.v);
                onClearDay();
              }}
              className={cx(
                'cursor-pointer px-2 pt-1.5 pb-2.5 font-medium max-md:shrink-0 max-md:whitespace-nowrap max-md:pt-2.5',
                on ? 'text-blue shadow-[inset_0_-2px_0_var(--blue)]' : 'text-sub hover:text-ink',
              )}
            >
              {x.label} <span className="font-normal text-sub">{x.n}</span>
            </button>
          );
        })}
      </div>
      {day ? (
        <div className="flex items-center gap-2 bg-bluebg px-4 py-2 text-[13px] text-blue">
          <span className="flex-1">Termin: {dayLabel}</span>
          <button type="button" onClick={onClearDay} className="cursor-pointer font-medium hover:underline">
            Pokaż wszystkie
          </button>
        </div>
      ) : null}
      {update.error ? (
        <p role="alert" className="px-4 pt-2 text-[13px] text-red">
          {update.error.message}
        </p>
      ) : null}
      {visible.length ? (
        <ul className="pt-1 pb-2">
          {visible.map((g) => (
            <li key={g.label}>
              <div className={cx('px-4 pt-2.5 pb-1 text-xs font-semibold', g.tone ? 'text-red' : 'text-sub')}>
                {g.label}
              </div>
              <ul>
                {g.items.map((t) => (
                  <TaskRow
                    key={t.key}
                    t={t}
                    today={d.today}
                    done={!!completed[t.key]}
                    busy={update.isPending && update.variables?.key === t.key}
                    onToggle={canWrite && t.assignee?.id === me.id ? () => toggle(t) : null}
                  />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-8 text-center text-sub">{empty}</p>
      )}
    </Section>
  );
}

// ---------- Co się zmieniło ----------

type Who = 'all' | 'people' | 'agents';

function ChangeItem({ c }: { c: DashboardChangeDto }) {
  const [open, setOpen] = useState(false);
  const first = c.events[0]!;
  const many = c.events.length > 1;
  return (
    <li className="flex gap-3 px-4 py-2">
      <PersonAvatar p={c.actor} size={28} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <span className="font-semibold">{c.actor?.name ?? 'System'}</span>
          {c.actor?.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
          {many ? (
            <span className="text-sub">
              {plural(c.events.length, ['zmiana', 'zmiany', 'zmian'])}
              {c.project ? ` w projekcie ${c.project.name}` : ''}
            </span>
          ) : (
            <span>
              <EventObjectLink e={first} /> <span className="text-sub">{describeEvent(first)}</span>
            </span>
          )}
        </div>
        {!many && c.project && first.objectType !== 'project' ? (
          <div className="text-[13px] text-sub">{c.project.name}</div>
        ) : null}
        {many ? (
          <>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="mt-0.5 cursor-pointer text-[13px] text-blue hover:underline"
            >
              {open ? 'Zwiń' : 'Pokaż zmiany'}
            </button>
            {open ? (
              <ul className="mt-1.5 flex flex-col gap-1 border-l-2 border-line pl-3 text-[13px]">
                {c.events.map((e) => (
                  <li key={e.seq}>
                    <EventObjectLink e={e} /> <span className="text-sub">{describeEvent(e)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
      <time dateTime={c.at} className="text-xs whitespace-nowrap text-sub">
        {when(c.at)}
      </time>
    </li>
  );
}

function Changes({ d }: { d: DashboardDto }) {
  const [who, setWho] = useState<Who>('all');
  const list = d.changes.filter(
    (c) => who === 'all' || (who === 'agents' ? c.actor?.kind === 'agent' : c.actor?.kind !== 'agent'),
  );
  return (
    <Section
      id="dash-changes"
      title="Co się zmieniło"
      action={
        <Segmented
          label="Kto"
          value={who}
          onChange={setWho}
          options={[
            { v: 'all', label: 'Wszystko' },
            { v: 'people', label: 'Ludzie' },
            { v: 'agents', label: 'Agenci' },
          ]}
        />
      }
    >
      <p className="px-4 pb-1 text-xs text-sub">Od Twojej ostatniej wizyty, {when(d.since)}</p>
      {list.length ? (
        <ul className="pb-2">
          {list.map((c) => (
            <ChangeItem key={c.events[0]!.seq} c={c} />
          ))}
        </ul>
      ) : (
        <p className="px-4 py-6 text-center text-sub">
          {who === 'agents'
            ? 'Agenci nic nie zmienili od Twojej ostatniej wizyty.'
            : 'Od Twojej ostatniej wizyty nikt nic nie zmienił.'}
        </p>
      )}
      <div className="border-t border-line px-4 py-2.5">
        <Link href="/activity" className="text-[13px] text-blue hover:underline">
          Pełna aktywność
        </Link>
      </div>
    </Section>
  );
}

// ---------- Czeka na Ciebie ----------

function Proposal({ p }: { p: ChangeRequestDto }) {
  const decide = useDecideProposal();
  return (
    <li className="border-t border-soft px-4 py-2.5">
      <div className="flex items-baseline gap-2">
        <Lozenge tone="agent">Propozycja</Lozenge>
        <span className="min-w-0 flex-1 truncate text-xs text-sub">
          {p.agent.name}
          {p.objectKey ? `, ${p.objectKey}` : p.project ? `, ${p.project.key}` : ''}
        </span>
        <span className="text-xs text-sub">{when(p.createdAt)}</span>
      </div>
      <div className="mt-1 font-medium">{p.summary}</div>
      {p.stale ? (
        <p className="mt-1 text-[13px] text-amber">
          Obiekt zmienił się od czasu propozycji: porównaj przed decyzją.
        </p>
      ) : null}
      {decide.error ? (
        <p role="alert" className="mt-1 text-[13px] text-red">
          {decide.error.message}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {p.stale ? null : (
          <>
            <Button
              variant="primary"
              className="h-7 text-[13px] max-md:h-10 max-md:flex-1"
              busy={decide.isPending && decide.variables?.accept}
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: p.id, accept: true })}
            >
              Zaakceptuj
            </Button>
            <Button
              className="h-7 text-[13px] max-md:h-10 max-md:flex-1"
              busy={decide.isPending && !decide.variables?.accept}
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: p.id, accept: false })}
            >
              Odrzuć
            </Button>
          </>
        )}
        <Link href="/proposals" className="ml-auto text-[13px] text-blue hover:underline">
          Porównaj zmiany
        </Link>
      </div>
    </li>
  );
}

function Mention({ n }: { n: NotificationDto }) {
  const read = useMarkRead();
  return (
    <li className="border-t border-soft px-4 py-2.5">
      <div className="flex items-baseline gap-2">
        <Lozenge tone="blue">{n.type === 'mention' ? 'Wzmianka' : 'Komentarz'}</Lozenge>
        <span className="min-w-0 flex-1 truncate text-xs text-sub">
          {n.actor?.name ?? 'Ktoś'}
          {n.objectKey ? `, ${n.objectKey}` : ''}
        </span>
        <span className="text-xs text-sub">{when(n.createdAt)}</span>
      </div>
      <Link
        href={objectHref(n.objectType, n.objectKey)}
        onClick={() => read.mutate({ ids: [n.id] })}
        className="mt-1 block font-medium hover:underline"
      >
        {n.title}
      </Link>
      {n.excerpt ? <p className="mt-0.5 line-clamp-2 text-[13px] text-sub">„{n.excerpt}”</p> : null}
    </li>
  );
}

function Waiting({ d }: { d: DashboardDto }) {
  const count = d.proposals.length + d.mentions.length;
  return (
    <Section id="dash-waiting" title="Czeka na Ciebie">
      {count ? (
        <ul className="pb-1.5">
          {d.proposals.slice(0, 5).map((p) => (
            <Proposal key={p.id} p={p} />
          ))}
          {d.mentions.slice(0, 5).map((n) => (
            <Mention key={n.id} n={n} />
          ))}
        </ul>
      ) : (
        <p className="px-4 pt-1 pb-4 text-sub">Nic nie czeka na Twoją decyzję.</p>
      )}
      {d.proposals.length > 5 ? (
        <div className="border-t border-line px-4 py-2.5">
          <Link href="/proposals" className="text-[13px] text-blue hover:underline">
            Wszystkie propozycje ({d.proposals.length})
          </Link>
        </div>
      ) : null}
    </Section>
  );
}

// ---------- Projekty i agenci ----------

function Projects({ list }: { list: DashboardProjectDto[] }) {
  return (
    <Section id="dash-projects" title="Moje projekty">
      {list.length ? (
        <div className="flex flex-col gap-3.5 px-4 pb-4">
          {list.map((p) => {
            const pct = (n: number) => (p.total ? Math.round((n / p.total) * 100) : 0);
            return (
              <div key={p.key}>
                <div className="mb-1.5 flex items-baseline gap-2">
                  <Link
                    href={`/projects/${p.key}`}
                    className="min-w-0 flex-1 truncate font-medium hover:underline"
                  >
                    {p.name}
                  </Link>
                  <span className="text-xs text-sub">
                    {p.done} z {plural(p.total, ['zadania', 'zadań', 'zadań'])}
                  </span>
                </div>
                <div
                  role="img"
                  aria-label={`${p.name}: ${pct(p.done)}% zrobione, ${pct(p.inReview)}% w przeglądzie`}
                  className="flex h-1.5 overflow-hidden rounded-full bg-soft"
                >
                  <span className="bg-green" style={{ width: `${pct(p.done)}%` }} />
                  <span className="bg-blue opacity-50" style={{ width: `${pct(p.inReview)}%` }} />
                </div>
                {p.overdue ? (
                  <div className="mt-1 text-xs text-red">
                    {plural(p.overdue, ['zadanie', 'zadania', 'zadań'])} po terminie
                  </div>
                ) : null}
              </div>
            );
          })}
          <div className="flex gap-3.5 text-xs text-sub" aria-hidden>
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-green" />
              Zrobione
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-blue opacity-50" />W przeglądzie
            </span>
          </div>
        </div>
      ) : (
        <p className="px-4 pt-1 pb-4 text-sub">
          Nie należysz jeszcze do żadnego projektu.{' '}
          <Link href="/projects" className="text-blue hover:underline">
            Przejrzyj projekty
          </Link>
        </p>
      )}
    </Section>
  );
}

function Agents({ list }: { list: DashboardAgentDto[] }) {
  return (
    <Section
      id="dash-agents"
      title="Agenci"
      action={
        <Link href="/admin/agents" className="text-[13px] text-blue hover:underline">
          Zarządzaj
        </Link>
      }
    >
      {list.length ? (
        <ul className="px-4 pb-1.5">
          {list.map((a) => (
            <li key={a.agent.id} className="flex items-center gap-2.5 border-t border-soft py-2">
              <PersonAvatar p={a.agent} size={28} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{a.agent.name}</div>
                <div className="text-xs text-sub">
                  {a.lastSeenAt ? `Ostatnio ${ago(a.lastSeenAt)}` : 'Jeszcze nie łączył się z API'},{' '}
                  {plural(a.callsToday, ['wywołanie', 'wywołania', 'wywołań'])} dziś
                </div>
              </div>
              {a.status === 'suspended' ? (
                <Lozenge>Wstrzymany</Lozenge>
              ) : a.errorsToday ? (
                <Lozenge tone="red">{plural(a.errorsToday, ['błąd', 'błędy', 'błędów'])}</Lozenge>
              ) : (
                <Lozenge tone="green">Aktywny</Lozenge>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 pt-1 pb-4 text-sub">
          Brak agentów.{' '}
          <Link href="/admin/agents" className="text-blue hover:underline">
            Podłącz agenta kluczem API
          </Link>
        </p>
      )}
    </Section>
  );
}

// ---------- Strona ----------

function Skeleton() {
  const bar = 'animate-pulse rounded bg-soft';
  return (
    <div role="status" aria-busy="true" aria-label="Wczytywanie pulpitu" className="flex flex-col gap-6">
      <div className={cx(bar, 'h-[92px]')} />
      <div className="flex flex-wrap gap-6">
        <div className={cx(bar, 'h-80 min-w-0 flex-[999_1_520px]')} />
        <div className={cx(bar, 'h-80 min-w-0 flex-[1_1_300px]')} />
      </div>
    </div>
  );
}

function summary(d: DashboardDto, meId: string): string {
  const mine = d.tasks.filter((t) => t.assignee?.id === meId && t.dueDate);
  const today = mine.filter((t) => t.dueDate === d.today).length;
  const overdue = mine.filter((t) => t.dueDate! < d.today).length;
  const parts: string[] = [];
  if (today) parts.push(`${plural(today, ['zadanie', 'zadania', 'zadań'])} z terminem na dziś`);
  if (overdue) parts.push(plural(overdue, ['zaległe zadanie', 'zaległe zadania', 'zaległych zadań']));
  if (d.proposals.length)
    parts.push(
      `${plural(d.proposals.length, ['propozycję', 'propozycje', 'propozycji'])} agentów do decyzji`,
    );
  if (!parts.length) return 'Nic pilnego: brak terminów na dziś i decyzji do podjęcia.';
  const last = parts.length > 1 ? ` i ${parts.pop()}` : '';
  return `Masz ${parts.join(', ')}${last}.`;
}

export function DashboardView() {
  const me = useMe();
  const canWrite = useCanWrite();
  const { openCreate } = useTaskUi();
  const q = useDashboard();
  const [day, setDay] = useState<DayFilter>(null);
  const d = q.data;
  const hour = new Date().getHours();
  const greeting = hour >= 18 ? 'Dobry wieczór' : 'Dzień dobry';
  const firstName = me.name.split(/\s+/)[0];
  const overdue = d
    ? d.tasks.filter((t) => t.assignee?.id === me.id && t.dueDate && t.dueDate < d.today).length
    : 0;

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-[1_1_420px]">
          <p className="mb-1 text-sub first-letter:uppercase">{longDate.format(new Date())}</p>
          <h1 className="text-2xl leading-8 font-semibold tracking-[-0.01em]">
            {greeting}, {firstName}
          </h1>
          {d ? <p className="mt-1.5 text-sub">{summary(d, me.id)}</p> : null}
        </div>
        {canWrite ? (
          <Button variant="primary" className="max-md:hidden" onClick={() => openCreate()}>
            Utwórz zadanie
          </Button>
        ) : null}
      </div>

      {q.error ? (
        <Alert>
          Nie udało się wczytać pulpitu: {q.error.message}{' '}
          <button
            type="button"
            className="cursor-pointer font-semibold underline"
            onClick={() => q.refetch()}
          >
            Spróbuj ponownie
          </button>
        </Alert>
      ) : null}
      {!d && !q.error ? <Skeleton /> : null}

      {d ? (
        <>
          <Ribbon d={d} overdue={overdue} value={day} onChange={setDay} />
          <div className="flex flex-wrap items-start gap-6">
            <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
              {/* Gdy kolumny się nie mieszczą obok siebie, decyzje idą na górę: to one wymagają reakcji. */}
              <div className="contents xl:hidden">
                <Waiting d={d} />
              </div>
              <Todo d={d} day={day} onClearDay={() => setDay(null)} />
              <Changes d={d} />
            </div>
            <aside aria-label="Decyzje i kontekst" className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
              <div className="hidden xl:contents">
                <Waiting d={d} />
              </div>
              <Projects list={d.projects} />
              {d.agents ? <Agents list={d.agents} /> : null}
            </aside>
          </div>
        </>
      ) : null}
    </div>
  );
}
