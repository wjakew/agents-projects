'use client';

import { type AssistantAdminUsageDto, assistantToolLabel } from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Segmented } from '@/components/ui';
import { PersonAvatar } from '@/components/work';
import { api } from '@/lib/api';
import { Loading, num, Panel, usd } from './shared';

const RANGES = { '7': '7 dni', '30': '30 dni', '90': '90 dni' } as const;
type Range = keyof typeof RANGES;

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border border-line px-4 py-3">
      <div className="text-xs font-semibold text-sub">{label}</div>
      <div className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</div>
      {sub ? <div className="text-xs text-sub">{sub}</div> : null}
    </div>
  );
}

/** Koszt dzienny jako słupki; wartość w podpowiedzi i w tabeli dla czytników ekranu. */
function DailyChart({ daily }: { daily: AssistantAdminUsageDto['daily'] }) {
  const max = Math.max(...daily.map((d) => d.costUsd), 0);
  if (!daily.length || max === 0)
    return <p className="py-8 text-center text-[13px] text-sub">Brak zapytań w tym okresie.</p>;
  const fmt = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' });
  return (
    <figure>
      <div className="flex h-40 items-end gap-[3px]" aria-hidden>
        {daily.map((d) => (
          <div
            key={d.day}
            title={`${fmt(d.day)}: ${usd(d.costUsd)} · zapytania: ${d.runs}`}
            className="min-w-[3px] flex-1 rounded-t-[2px] bg-agent/80 hover:bg-agent"
            style={{ height: `${Math.max(2, (d.costUsd / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-sub" aria-hidden>
        <span>{fmt(daily[0]!.day)}</span>
        <span>najwyżej {usd(max)} dziennie</span>
        <span>{fmt(daily[daily.length - 1]!.day)}</span>
      </div>
      <table className="sr-only">
        <caption>Koszt dzienny</caption>
        <tbody>
          {daily.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              <td>{usd(d.costUsd)}</td>
              <td>{d.runs} zapytań</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Zużycie: liczby, koszt dzienny, budżet, najaktywniejsze osoby i narzędzia. Bez treści rozmów. */
export function AssistantUsage() {
  const [range, setRange] = useState<Range>('30');
  const q = useQuery({
    queryKey: ['admin-assistant-usage', range],
    queryFn: () => api<AssistantAdminUsageDto>(`/admin/assistant/usage?days=${range}`),
  });
  const u = q.data;
  const budgetPct =
    u && u.monthlyBudgetUsd > 0 ? Math.min(100, (u.monthCostUsd / u.monthlyBudgetUsd) * 100) : null;
  return (
    <div className="grid w-full gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Okres"
          value={range}
          options={(Object.keys(RANGES) as Range[]).map((k) => ({ v: k, label: RANGES[k] }))}
          onChange={setRange}
        />
        <span className="text-[13px] text-sub">Treść prywatnych rozmów nie jest widoczna, tylko liczby.</span>
      </div>
      {!u ? (
        <Loading error={q.error} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Zapytania"
              value={num(u.totals.runs)}
              sub={`rozmowy ${num(u.totals.chatRuns)} · wzmianki ${num(u.totals.mentionRuns)}`}
            />
            <Stat
              label="Koszt"
              value={usd(u.totals.costUsd)}
              sub={`${num(u.totals.inputTokens + u.totals.outputTokens)} tokenów`}
            />
            <Stat
              label="Wywołania narzędzi"
              value={num(u.totals.toolCalls)}
              sub={`w tym zmiany: ${num(u.totals.writes)}`}
            />
            <Stat
              label="Błędy"
              value={num(u.totals.errors)}
              sub={u.totals.p95Ms != null ? `p95 czasu: ${(u.totals.p95Ms / 1000).toFixed(1)} s` : undefined}
            />
          </div>

          <Panel title="Koszt dzienny">
            <DailyChart daily={u.daily} />
          </Panel>

          <Panel title="Budżet w tym miesiącu">
            {budgetPct == null ? (
              <p className="text-[13px] text-sub">
                Wydano {usd(u.monthCostUsd)}. Budżet bez limitu (ustawisz go w zakładce Dostęp i limity).
              </p>
            ) : (
              <>
                <meter
                  className="sr-only"
                  min={0}
                  max={100}
                  value={Math.round(budgetPct)}
                  aria-label="Wykorzystanie budżetu"
                />
                <div className="h-2 overflow-hidden rounded-full bg-soft" aria-hidden>
                  <div
                    className={
                      budgetPct >= 90
                        ? 'h-full bg-red'
                        : budgetPct >= 70
                          ? 'h-full bg-amber'
                          : 'h-full bg-green'
                    }
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[13px] text-sub">
                  {usd(u.monthCostUsd)} z {usd(u.monthlyBudgetUsd)} ({Math.round(budgetPct)}%)
                </p>
              </>
            )}
          </Panel>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Osoby">
              {u.users.length ? (
                <table className="w-full text-[13px]">
                  <thead className="text-left text-xs text-sub">
                    <tr>
                      <th className="pb-1 font-semibold">Osoba</th>
                      <th className="pb-1 text-right font-semibold">Zapytania</th>
                      <th className="pb-1 text-right font-semibold">Dziś</th>
                      <th className="pb-1 text-right font-semibold">Koszt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {u.users.map((r) => (
                      <tr key={r.user.id} className="border-t border-line">
                        <td className="py-1.5">
                          <span className="flex items-center gap-2">
                            <PersonAvatar p={r.user} size={22} />
                            <span className="truncate">{r.user.name}</span>
                          </span>
                        </td>
                        <td className="text-right tabular-nums">{num(r.runs)}</td>
                        <td className="text-right tabular-nums">{num(r.usedToday)}</td>
                        <td className="text-right tabular-nums">{usd(r.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-[13px] text-sub">Nikt jeszcze nie używał agenta.</p>
              )}
            </Panel>
            <Panel title="Narzędzia">
              {u.tools.length ? (
                <ul className="grid gap-1.5 text-[13px]">
                  {u.tools.map((t) => {
                    const max = u.tools[0]!.calls || 1;
                    return (
                      <li key={t.tool} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
                        <span className="truncate" title={t.tool}>
                          {assistantToolLabel(t.tool)}
                        </span>
                        <span className="tabular-nums text-sub">
                          {num(t.calls)}
                          {t.errors ? <span className="text-red"> · błędy {t.errors}</span> : null}
                        </span>
                        <span className="col-span-2 h-1 overflow-hidden rounded-full bg-soft" aria-hidden>
                          <span
                            className="block h-full bg-agent/70"
                            style={{ width: `${(t.calls / max) * 100}%` }}
                          />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-[13px] text-sub">Brak wywołań narzędzi.</p>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
