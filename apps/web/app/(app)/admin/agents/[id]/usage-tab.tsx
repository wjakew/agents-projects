'use client';

import type { AgentUsageDto } from '@ap/shared';
import { useState } from 'react';
import { Alert, cx, Lozenge, Spinner } from '@/components/ui';
import { Card, type Days, nf, pct, Tile, useAgent, useAgentUsage } from './agent-data';

const RANGES: { days: Days; label: string }[] = [
  { days: 1, label: '24 h' },
  { days: 7, label: '7 dni' },
  { days: 30, label: '30 dni' },
];
const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-top';
const hourFmt = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short' });
const fullFmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });

/** Zaokrąglenie górnej granicy osi do „ładnej” liczby (1, 2, 5 × 10ⁿ). */
function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * p).find((m) => m >= v) ?? v;
}

/** Słupki skumulowane: udane wywołania + błędy, z podpowiedzią po najechaniu i widokiem tabeli. */
export function CallsChart({
  data,
  days,
  compact,
}: {
  data: AgentUsageDto['series'];
  days: Days;
  /** Bez legendy i tabeli: na Przeglądzie. */
  compact?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(...data.map((d) => d.calls), 0));
  const label = (iso: string) => (days === 1 ? hourFmt : dayFmt).format(new Date(iso));
  const every = days === 1 ? 6 : days === 7 ? 1 : 5;
  const h = hover === null ? null : data[hover];
  return (
    <figure className="m-0">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sub">
        {compact ? null : <span className="font-semibold text-ink">Wywołania API</span>}
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[2px] bg-viz-1" /> udane
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[2px] bg-viz-err" /> błędy
        </span>
      </figcaption>
      <div className="relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div className="flex h-36 flex-col justify-between text-right text-[11px] text-sub tabular-nums">
          <span>{nf.format(max)}</span>
          <span>{nf.format(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="relative h-36">
          {[0, 50, 100].map((p) => (
            <div
              key={p}
              aria-hidden
              className="absolute inset-x-0 border-t border-line"
              style={{ top: `${p}%` }}
            />
          ))}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {data.map((d, i) => {
              const ok = d.calls - d.errors;
              return (
                <button
                  type="button"
                  key={d.at}
                  aria-label={`${label(d.at)}: ${d.calls} wywołań, ${d.errors} błędów`}
                  className={cx(
                    'flex h-full min-w-0 flex-1 cursor-default flex-col justify-end gap-[2px] rounded-t-[4px] outline-offset-1',
                    hover === i && 'bg-soft',
                  )}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                >
                  {d.errors ? (
                    <span
                      className={cx('block w-full bg-viz-err', ok ? '' : 'rounded-t-[4px]')}
                      style={{ height: `${(d.errors / max) * 100}%` }}
                    />
                  ) : null}
                  {ok ? (
                    <span
                      className={cx('block w-full bg-viz-1', d.errors ? '' : 'rounded-t-[4px]')}
                      style={{ height: `${(ok / max) * 100}%` }}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
          {h && hover !== null ? (
            <div
              role="status"
              className="pointer-events-none absolute -top-2 z-10 min-w-32 rounded-[3px] border border-line bg-bg px-2.5 py-1.5 text-xs shadow-md"
              style={{
                left: `${((hover + 0.5) / data.length) * 100}%`,
                transform: `translate(${hover > data.length / 2 ? '-100%' : '0'}, -100%)`,
              }}
            >
              <div className="font-semibold">{fullFmt.format(new Date(h.at))}</div>
              <div className="flex justify-between gap-3">
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-[2px] bg-viz-1" />
                  udane
                </span>
                <span className="tabular-nums">{nf.format(h.calls - h.errors)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-[2px] bg-viz-err" />
                  błędy
                </span>
                <span className="tabular-nums">{nf.format(h.errors)}</span>
              </div>
            </div>
          ) : null}
        </div>
        <span />
        <div className="relative mt-1 h-4 text-[11px] text-sub">
          {data.map((d, i) =>
            i % every === 0 ? (
              <span
                key={d.at}
                className="absolute -translate-x-1/2 whitespace-nowrap"
                style={{ left: `${((i + 0.5) / data.length) * 100}%` }}
              >
                {label(d.at)}
              </span>
            ) : null,
          )}
        </div>
      </div>
      <details className={cx('mt-2 text-[13px]', compact && 'hidden')}>
        <summary className="cursor-pointer text-xs text-sub">Pokaż jako tabelę</summary>
        <table className="mt-1 border-collapse">
          <thead>
            <tr>
              <th className={th}>{days === 1 ? 'Godzina' : 'Dzień'}</th>
              <th className={`${th} text-right`}>Wywołania</th>
              <th className={`${th} text-right`}>Błędy</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.at}>
                <td className={td}>{fullFmt.format(new Date(d.at))}</td>
                <td className={`${td} text-right tabular-nums`}>{d.calls}</td>
                <td className={`${td} text-right tabular-nums`}>{d.errors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

type ErrFilter = 'all' | 'client' | 'server';

/** Segmentowy przełącznik (okres, filtr). */
export function Segmented<T extends string | number>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <fieldset className="inline-flex rounded-[3px] border-0 bg-soft p-0.5" aria-label={label}>
      {options.map(([v, l]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cx(
            'h-7 cursor-pointer rounded-[3px] px-3 text-[13px] font-medium whitespace-nowrap max-md:h-9',
            value === v ? 'bg-bg text-ink shadow-sm' : 'text-sub hover:text-ink',
          )}
        >
          {l}
        </button>
      ))}
    </fieldset>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <div className="mt-1 h-1.5 rounded-full bg-soft">
      <div className="h-1.5 rounded-full bg-viz-1" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </div>
  );
}

export function AgentUsageTab() {
  const a = useAgent();
  const [days, setDays] = useState<Days>(7);
  const [filter, setFilter] = useState<ErrFilter>('all');
  const q = useAgentUsage(a.id, days);
  const u = q.data;
  const delivered = u ? u.webhooks.succeeded + u.webhooks.failed : 0;
  const errors = (u?.recentErrors ?? []).filter((e) =>
    filter === 'all' ? true : filter === 'client' ? e.status < 500 : e.status >= 500,
  );
  const maxKey = Math.max(0, ...(u?.byKey.map((k) => k.calls) ?? []));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="Okres"
          value={days}
          onChange={setDays}
          options={RANGES.map((r) => [r.days, r.label] as [Days, string])}
        />
        <span className="flex-1" />
        <span className="text-xs text-sub">Dane godzinowe, odświeżane co minutę</span>
      </div>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      {!u ? (
        <p className="py-8 text-center text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile
              label="Wywołania"
              value={nf.format(u.calls)}
              sub={days > 1 ? `średnio ${nf.format(Math.round(u.calls / days))} dziennie` : undefined}
            />
            <Tile
              label="Błędy"
              value={nf.format(u.errors)}
              sub={u.calls ? `${pct(u.errors, u.calls)} wywołań` : undefined}
            />
            <Tile label="Zmiany danych" value={nf.format(u.changes)} />
            <Tile
              label="Dostawy webhooków"
              value={delivered ? pct(u.webhooks.succeeded, delivered) : '—'}
              sub={
                delivered || u.webhooks.pending
                  ? `${u.webhooks.succeeded} z ${delivered} udanych${u.webhooks.pending ? ` · ${u.webhooks.pending} w kolejce` : ''}`
                  : 'brak dostaw'
              }
            />
          </div>
          <Card title="Wywołania i błędy">
            <CallsChart data={u.series} days={days} />
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card title="Według klucza">
              {u.byKey.length ? (
                <ul className="grid gap-2.5 text-[13px]">
                  {u.byKey.map((k) => (
                    <li key={k.keyId}>
                      <div className="flex gap-2">
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-mono text-xs">{k.prefix}…</span> {k.name}
                        </span>
                        <span className="font-semibold tabular-nums">{nf.format(k.calls)}</span>
                      </div>
                      <Bar value={k.calls} max={maxKey} />
                      {k.errors ? (
                        <span className="text-xs text-sub">{nf.format(k.errors)} błędów</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-sub">Brak wywołań w tym okresie.</p>
              )}
            </Card>
            <Card title="Według odpowiedzi">
              <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-soft" aria-hidden>
                <span
                  className="bg-viz-1"
                  style={{ width: `${u.calls ? ((u.calls - u.errors) / u.calls) * 100 : 0}%` }}
                />
                <span
                  className="bg-amber"
                  style={{ width: `${u.calls ? (u.errorsByClass.client / u.calls) * 100 : 0}%` }}
                />
                <span
                  className="bg-viz-err"
                  style={{ width: `${u.calls ? (u.errorsByClass.server / u.calls) * 100 : 0}%` }}
                />
              </div>
              <dl className="grid grid-cols-[1fr_auto] gap-1.5 text-[13px]">
                <dt>2xx: udane</dt>
                <dd className="font-semibold tabular-nums">{nf.format(u.calls - u.errors)}</dd>
                <dt>4xx: błędy agenta (uprawnienia, walidacja, konflikty)</dt>
                <dd className="font-semibold tabular-nums">{nf.format(u.errorsByClass.client)}</dd>
                <dt>5xx: błędy serwera</dt>
                <dd className="font-semibold tabular-nums">{nf.format(u.errorsByClass.server)}</dd>
              </dl>
            </Card>
          </div>
          <section aria-labelledby="errors-h">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 id="errors-h" className="flex-1 text-sm font-semibold">
                Błędy wywołań{' '}
                <span className="font-normal text-sub">· przechowywane 14 dni, ostatnie 50</span>
              </h2>
              <Segmented
                label="Rodzaj błędów"
                value={filter}
                onChange={setFilter}
                options={[
                  ['all', `Wszystkie ${u.errorsByClass.client + u.errorsByClass.server}`],
                  ['client', `4xx ${u.errorsByClass.client}`],
                  ['server', `5xx ${u.errorsByClass.server}`],
                ]}
              />
            </div>
            {errors.length ? (
              <div className="overflow-x-auto">
                <table className="ap-stack w-full border-collapse text-[13px]">
                  <thead>
                    <tr>
                      <th className={th}>Kiedy</th>
                      <th className={th}>Wywołanie</th>
                      <th className={th}>Kod</th>
                      <th className={th}>Komunikat</th>
                      <th className={th}>Klucz</th>
                    </tr>
                  </thead>
                  <tbody>
                    {errors.map((e) => (
                      <tr key={`${e.at}-${e.path}-${e.status}`}>
                        <td data-label="Kiedy" className={`${td} whitespace-nowrap`}>
                          {fullFmt.format(new Date(e.at))}
                        </td>
                        <td data-label="Wywołanie" className={`${td} font-mono text-xs break-all`}>
                          {e.method} {e.path}
                        </td>
                        <td data-label="Kod" className={td}>
                          <Lozenge tone={e.status >= 500 ? 'red' : 'amber'}>{e.status}</Lozenge>
                        </td>
                        <td data-label="Komunikat" className={td}>
                          {e.detail}
                        </td>
                        <td data-label="Klucz" className={`${td} font-mono text-xs`}>
                          {e.keyPrefix ? `${e.keyPrefix}…` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[13px] text-sub">Brak błędów w tym okresie.</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
