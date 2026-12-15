'use client';

import type { EventHeatmapDayDto, EventHeatmapDto } from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import { type KeyboardEvent, type MouseEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { cx, plural, Segmented } from './ui';

/*
 * Mapa aktywności w stylu GitHuba: kolumna to tydzień (od poniedziałku), wiersz to dzień tygodnia,
 * kolor to liczba zmian (zdarzeń feedu) danego dnia. Na pulpicie wszystkie projekty, na stronie
 * projektu tylko ten projekt. Dni liczymy w strefie czasowej przeglądarki.
 */

const WEEKS = 53;
const CELL = 11;
const GAP = 3;
const STEP = CELL + GAP;
const LEFT = 28; // etykiety dni tygodnia
const TOP = 16; // etykiety miesięcy
const ROWS = 7;

type Who = 'all' | 'humans' | 'agents';
const WHO: { v: Who; label: string }[] = [
  { v: 'all', label: 'Wszyscy' },
  { v: 'humans', label: 'Ludzie' },
  { v: 'agents', label: 'Agenci' },
];

/** Skala sekwencyjna: jeden odcień (--viz-1) coraz mocniej nasycony na tle pustego dnia. */
const LEVELS = [
  'var(--soft)',
  'color-mix(in oklab, var(--viz-1) 28%, var(--soft))',
  'color-mix(in oklab, var(--viz-1) 52%, var(--soft))',
  'color-mix(in oklab, var(--viz-1) 76%, var(--soft))',
  'var(--viz-1)',
];
const level = (n: number, max: number) => (n <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4)));

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const fullDate = new Intl.DateTimeFormat('pl-PL', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortDate = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('pl-PL', { month: 'short', timeZone: 'UTC' });
const WEEKDAYS = ['Pn', '', 'Śr', '', 'Pt', '', ''];

const changes = (n: number) => plural(n, ['zmiana', 'zmiany', 'zmian']);

function describeDay(d: EventHeatmapDayDto): string {
  const date = fullDate.format(utc(d.date));
  if (!d.count) return `${date}: brak zmian`;
  const humans = d.count - d.agents;
  const split =
    d.agents && humans
      ? ` (agenci: ${d.agents}, ludzie: ${humans})`
      : d.agents
        ? ' (wszystkie od agentów)'
        : '';
  return `${date}: ${changes(d.count)}${split}`;
}

/** Bieżąca seria (dziś albo do wczoraj) i najdłuższa seria dni ze zmianami. */
function streaks(days: EventHeatmapDayDto[]) {
  let best = 0;
  let run = 0;
  for (const d of days) {
    run = d.count ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let current = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i]!.count) current++;
    else if (i === days.length - 1)
      continue; // dziś jeszcze nic: seria do wczoraj trwa
    else break;
  }
  return { current, best };
}

function useHeatmap(project: string | undefined, who: Who) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const p = new URLSearchParams({ weeks: String(WEEKS), tz });
  if (project) p.set('project', project);
  if (who !== 'all') p.set('actor', who);
  return useQuery({
    // Klucz zaczyna się od 'events': zmiany na żywo (SSE) odświeżają mapę.
    queryKey: ['events', 'heatmap', project ?? null, who, tz],
    queryFn: () => api<EventHeatmapDto>(`/events/heatmap?${p}`),
    staleTime: 60_000,
    // Przy zmianie filtra zostaje poprzednia mapa zamiast migającego szkieletu.
    placeholderData: (prev) => prev,
  });
}

function Grid({ data }: { data: EventHeatmapDto }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const cols = Math.ceil(data.days.length / ROWS);
  const width = LEFT + cols * STEP - GAP;
  const height = TOP + ROWS * STEP - GAP;

  // Na wąskim ekranie pokazujemy najnowsze tygodnie (prawą stronę).
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  // Etykieta miesiąca nad tygodniem, w którym wypada 1. dzień miesiąca (z odstępem od poprzedniej).
  const months = useMemo(() => {
    const out: { col: number; label: string }[] = [];
    for (let c = 0; c < cols; c++) {
      const week = data.days.slice(c * ROWS, c * ROWS + ROWS);
      const first = week.find((d) => d.date.endsWith('-01'));
      const label = first
        ? monthName.format(utc(first.date))
        : c === 0
          ? monthName.format(utc(week[0]!.date))
          : null;
      if (!label) continue;
      if (out.length && c - out.at(-1)!.col < 3) {
        if (out.at(-1)!.col === 0)
          out.pop(); // pierwszy, niepełny miesiąc ustępuje
        else continue;
      }
      out.push({ col: c, label });
    }
    return out;
  }, [data.days, cols]);

  const last = data.days.length - 1;
  const onKey = (e: KeyboardEvent) => {
    const i = active ?? last;
    const move: Record<string, number> = { ArrowLeft: -ROWS, ArrowRight: ROWS, ArrowUp: -1, ArrowDown: 1 };
    let next: number | null = null;
    if (e.key in move) next = i + move[e.key]!;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next === null) return;
    e.preventDefault();
    setActive(Math.max(0, Math.min(last, next)));
  };
  // Dzień pod kursorem z pozycji myszy (komórki same nie są interaktywne).
  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const col = Math.floor((e.clientX - box.left - LEFT + GAP / 2) / STEP);
    const row = Math.floor((e.clientY - box.top - TOP + GAP / 2) / STEP);
    const i = col * ROWS + row;
    setActive(col >= 0 && row >= 0 && row < ROWS && i <= last ? i : focused ? active : null);
  };

  const shown = active !== null ? data.days[active] : undefined;
  const row = active !== null ? active % ROWS : 0;
  const ax = active !== null ? LEFT + Math.floor(active / ROWS) * STEP + CELL / 2 : 0;
  // Górne wiersze: podpowiedź pod komórką, dolne nad nią (kontener przewijany przycina wystające).
  const below = row < 3;
  const ay = TOP + row * STEP + (below ? CELL + 6 : -6);

  return (
    <div ref={scroller} className="overflow-x-auto pb-1">
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Mapa aktywności: ${changes(data.total)} od ${fullDate.format(utc(data.from))}`}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={active ?? last}
        aria-valuetext={describeDay(data.days[active ?? last]!)}
        aria-orientation="horizontal"
        onKeyDown={onKey}
        onFocus={() => {
          setFocused(true);
          setActive((a) => a ?? last);
        }}
        onBlur={() => {
          setFocused(false);
          setActive(null);
        }}
        onMouseMove={onMove}
        onMouseLeave={() => !focused && setActive(null)}
        className="relative rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-blue"
        style={{ width, minWidth: width }}
      >
        <svg width={width} height={height} aria-hidden className="block">
          {months.map((m) => (
            <text key={m.col} x={LEFT + m.col * STEP} y={10} className="fill-sub text-[10px]">
              {m.label}
            </text>
          ))}
          {WEEKDAYS.map((w, r) =>
            w ? (
              <text key={w} x={0} y={TOP + r * STEP + CELL - 2} className="fill-sub text-[10px]">
                {w}
              </text>
            ) : null,
          )}
          {data.days.map((d, i) => (
            <rect
              key={d.date}
              x={LEFT + Math.floor(i / ROWS) * STEP}
              y={TOP + (i % ROWS) * STEP}
              width={CELL}
              height={CELL}
              rx={2}
              fill={LEVELS[level(d.count, data.max)]}
              stroke={active === i ? 'var(--ink)' : d.date === data.to ? 'var(--sub)' : 'var(--line)'}
              strokeOpacity={active === i || d.date === data.to ? 1 : 0.5}
              strokeWidth={active === i ? 1.5 : 0.5}
            />
          ))}
        </svg>
        {shown ? (
          <div
            aria-hidden
            className={cx(
              'pointer-events-none absolute z-10 -translate-x-1/2 rounded-[3px] bg-ink px-2 py-1 text-xs whitespace-nowrap text-bg shadow-md',
              !below && '-translate-y-full',
            )}
            style={{ left: Math.min(Math.max(ax, 95), width - 95), top: ay }}
          >
            <span className="font-semibold">{shown.count ? changes(shown.count) : 'Brak zmian'}</span>
            {shown.count && shown.agents ? ` · agenci: ${shown.agents}` : ''} ·{' '}
            {shortDate.format(utc(shown.date))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Legend() {
  return (
    <span className="flex items-center gap-1 text-xs text-sub" aria-hidden>
      Mniej
      {LEVELS.map((c) => (
        <span key={c} className="size-[11px] rounded-[2px] border border-line/50" style={{ background: c }} />
      ))}
      Więcej
    </span>
  );
}

/** Mapa aktywności z filtrem autora i podsumowaniem. `project` zawęża do jednego projektu. */
export function ActivityHeatmap({
  project,
  title = 'Aktywność',
  className,
}: {
  project?: string;
  title?: string;
  className?: string;
}) {
  const [who, setWho] = useState<Who>('all');
  const q = useHeatmap(project, who);
  const headingId = useId();
  const d = q.data;
  const stats = useMemo(() => {
    if (!d) return null;
    const top = d.days.reduce<EventHeatmapDayDto | null>((b, x) => (x.count > (b?.count ?? 0) ? x : b), null);
    return { top, ...streaks(d.days) };
  }, [d]);

  return (
    <section aria-labelledby={headingId} className={cx('rounded-md border border-line', className)}>
      <div className="flex flex-wrap items-center gap-3 px-4 pt-3.5 pb-2">
        <div className="min-w-[220px] flex-1">
          <h2 id={headingId} className="text-base font-semibold">
            {title}
          </h2>
          <p className="text-[13px] text-sub">
            {d
              ? `${changes(d.total)} w ostatnim roku${
                  who === 'agents' ? ' od agentów' : who === 'humans' ? ' od ludzi' : ''
                }`
              : ' '}
          </p>
        </div>
        <Segmented label="Autor zmian" value={who} options={WHO} onChange={setWho} />
      </div>
      <div className="px-4 pb-3">
        {q.error ? (
          <p className="py-6 text-sub">
            Nie udało się wczytać mapy aktywności.{' '}
            <button
              type="button"
              className="cursor-pointer text-blue hover:underline"
              onClick={() => q.refetch()}
            >
              Spróbuj ponownie
            </button>
          </p>
        ) : d ? (
          <Grid data={d} />
        ) : (
          <div
            role="status"
            aria-label="Wczytywanie mapy aktywności"
            className="animate-pulse rounded bg-soft"
            style={{ height: TOP + ROWS * STEP - GAP, maxWidth: LEFT + WEEKS * STEP }}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line px-4 py-2.5 text-xs text-sub">
        {stats?.top ? (
          <span>
            Najwięcej: <span className="font-medium text-ink">{changes(stats.top.count)}</span>,{' '}
            {shortDate.format(utc(stats.top.date))}
          </span>
        ) : null}
        {stats ? (
          <span>
            Seria:{' '}
            <span className="font-medium text-ink">{plural(stats.current, ['dzień', 'dni', 'dni'])}</span>
            {stats.best > stats.current ? `, najdłuższa ${plural(stats.best, ['dzień', 'dni', 'dni'])}` : ''}
          </span>
        ) : null}
        <span className="flex-1" />
        <Legend />
      </div>
    </section>
  );
}
