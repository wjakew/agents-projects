'use client';

import type { AgentUsageDto } from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, cx, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { sectionTitle } from '../agent-forms';

type Days = 1 | 7 | 30;
const RANGES: { days: Days; label: string }[] = [
  { days: 1, label: '24 h' },
  { days: 7, label: '7 dni' },
  { days: 30, label: '30 dni' },
];
const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-top';
const nf = new Intl.NumberFormat('pl-PL');
const hourFmt = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short' });
const fullFmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[3px] border border-line px-3 py-2.5">
      <div className="text-xs font-semibold text-sub">{label}</div>
      <div className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</div>
      {sub ? <div className="text-xs text-sub">{sub}</div> : null}
    </div>
  );
}

/** Zaokrąglenie górnej granicy osi do „ładnej” liczby (1, 2, 5 × 10ⁿ). */
function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * p).find((m) => m >= v) ?? v;
}

/** Słupki skumulowane: udane wywołania + błędy, z podpowiedzią po najechaniu i widokiem tabeli. */
function CallsChart({ data, days }: { data: AgentUsageDto['series']; days: Days }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(...data.map((d) => d.calls), 0));
  const label = (iso: string) => (days === 1 ? hourFmt : dayFmt).format(new Date(iso));
  const every = days === 1 ? 6 : days === 7 ? 1 : 5;
  const h = hover === null ? null : data[hover];
  return (
    <figure className="m-0">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sub">
        <span className="font-semibold text-ink">Wywołania API</span>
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
      <details className="mt-2 text-[13px]">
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

export function AgentUsage({ agentId }: { agentId: string }) {
  const [days, setDays] = useState<Days>(1);
  const q = useQuery({
    queryKey: ['agent-usage', agentId, days],
    queryFn: () => api<AgentUsageDto>(`/agents/${agentId}/usage?days=${days}`),
    refetchInterval: 60_000,
  });
  const u = q.data;
  const rate = u?.calls ? Math.round((u.errors / u.calls) * 1000) / 10 : 0;
  const delivered = u ? u.webhooks.succeeded + u.webhooks.failed : 0;
  return (
    <section aria-labelledby="usage-h">
      <div className="flex items-center">
        <h2 id="usage-h" className={sectionTitle}>
          Użycie API
        </h2>
        <span className="flex-1" />
        <div
          role="radiogroup"
          aria-label="Zakres czasu"
          className="mt-6 flex rounded-[3px] border border-line"
        >
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              aria-pressed={days === r.days}
              onClick={() => setDays(r.days)}
              className={cx(
                'h-7 cursor-pointer px-2.5 text-xs font-medium first:rounded-l-[2px] last:rounded-r-[2px]',
                days === r.days ? 'bg-bluebg text-blue' : 'hover:bg-hover',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      {!u ? (
        <p className="py-6 text-center text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
            <Tile label="Wywołania" value={nf.format(u.calls)} />
            <Tile label="Błędy" value={nf.format(u.errors)} sub={u.calls ? `${rate}% wywołań` : undefined} />
            <Tile label="Zmiany danych" value={nf.format(u.changes)} />
            <Tile
              label="Webhooki"
              value={delivered ? `${Math.round((u.webhooks.succeeded / delivered) * 100)}%` : '—'}
              sub={
                delivered || u.webhooks.pending
                  ? `${u.webhooks.succeeded} dostarczonych · ${u.webhooks.failed} nieudanych${u.webhooks.pending ? ` · ${u.webhooks.pending} w kolejce` : ''}`
                  : 'brak dostarczeń'
              }
            />
          </div>
          <CallsChart data={u.series} days={days} />
          {u.byKey.length > 1 ? (
            <p className="mt-2 text-xs text-sub">
              Według kluczy:{' '}
              {u.byKey
                .map((k) => `${k.prefix}… ${nf.format(k.calls)}${k.errors ? ` (${k.errors} błędów)` : ''}`)
                .join(' · ')}
            </p>
          ) : null}
          <h3 className="mt-5 mb-1 text-sm font-semibold">Ostatnie błędy</h3>
          {u.recentErrors.length ? (
            <div className="overflow-x-auto">
              <table className="ap-stack w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Kiedy</th>
                    <th className={th}>Żądanie</th>
                    <th className={th}>Kod</th>
                    <th className={th}>Komunikat</th>
                    <th className={th}>Klucz</th>
                  </tr>
                </thead>
                <tbody>
                  {u.recentErrors.map((e) => (
                    <tr key={`${e.at}-${e.path}-${e.status}`}>
                      <td data-label="Kiedy" className={`${td} whitespace-nowrap`}>
                        {fullFmt.format(new Date(e.at))}
                      </td>
                      <td data-label="Żądanie" className={`${td} font-mono text-xs`}>
                        {e.method} {e.path}
                      </td>
                      <td data-label="Kod" className={`${td} tabular-nums`}>
                        {e.status}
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
        </>
      )}
    </section>
  );
}
