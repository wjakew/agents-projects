'use client';

import { type EventPageDto, permissionsSummary, scopeSummary } from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { describeEvent, EventObjectLink } from '@/components/events';
import { Icons } from '@/components/icons';
import { cx, Lozenge, plural, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { KeyStatus } from '../agent-forms';
import {
  agentHref,
  agentIssues,
  Card,
  daysLeft,
  expiringSoon,
  nf,
  pct,
  Tile,
  useAgent,
  useAgentUsage,
} from './agent-data';
import { CallsChart } from './usage-tab';

const time = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });
const dayTime = new Intl.DateTimeFormat('pl-PL', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

const more = 'inline-flex items-center gap-1 text-[13px] font-medium text-blue hover:underline';
const ISSUE_TONE = {
  amber: 'text-amber',
  red: 'text-red',
  agent: 'text-agent',
  blue: 'text-blue',
} as const;

function RecentActivity({ agentId }: { agentId: string }) {
  const q = useQuery({
    queryKey: ['agent-events', agentId, 'recent'],
    queryFn: () => api<EventPageDto>(`/events?actorId=${agentId}&limit=6`),
    refetchInterval: 30_000,
  });
  if (q.isPending)
    return (
      <p className="py-4 text-sub">
        <Spinner /> Ładowanie…
      </p>
    );
  if (q.error) return <p className="text-[13px] text-red">{q.error.message}</p>;
  if (!q.data.items.length)
    return <p className="text-[13px] text-sub">Agent nie wprowadził jeszcze żadnych zmian.</p>;
  return (
    <ol className="-mx-4">
      {q.data.items.map((e) => (
        <li
          key={e.seq}
          className="flex items-baseline gap-3 border-t border-line px-4 py-2 text-[13px] first:border-t-0"
        >
          <span className="w-24 shrink-0 text-sub tabular-nums max-sm:w-12">
            {isToday(e.at) ? time.format(new Date(e.at)) : dayTime.format(new Date(e.at))}
          </span>
          <span className="min-w-0 flex-1">
            <EventObjectLink e={e} /> {describeEvent(e)}
          </span>
          {e.project ? (
            <span className="max-sm:hidden">
              <Lozenge>{e.project.key}</Lozenge>
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function AgentOverview() {
  const a = useAgent();
  const usage = useAgentUsage(a.id, 7);
  const issues = agentIssues(a);
  const keys = a.keys.filter((k) => k.status === 'active');
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Wywołania · 24 h" value={nf.format(a.calls24h)} />
        <Tile
          label="Błędy · 24 h"
          value={nf.format(a.errors24h)}
          sub={a.calls24h ? `${pct(a.errors24h, a.calls24h)} wywołań` : undefined}
        />
        <Tile label="Zmiany danych · 24 h" value={nf.format(a.changes24h)} />
        <Tile
          label="Propozycje"
          value={nf.format(a.pendingProposals)}
          sub={
            a.pendingProposals
              ? 'czekają na decyzję'
              : a.mode === 'draft'
                ? 'brak oczekujących'
                : 'tryb pełny'
          }
        />
        <Tile
          label="Artefakty"
          value={
            a.artifacts ? (
              <Link href={`/artifacts?author=${a.id}`} className="text-blue hover:underline">
                {nf.format(a.artifacts)}
              </Link>
            ) : (
              0
            )
          }
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <Card
            title="Ruch API · 7 dni"
            action={
              <Link href={agentHref(a.id, 'usage')} className={more}>
                Szczegóły użycia
              </Link>
            }
          >
            {usage.data ? (
              <CallsChart data={usage.data.series} days={7} compact />
            ) : (
              <p className="py-10 text-center text-sub">
                <Spinner /> Ładowanie…
              </p>
            )}
          </Card>
          <Card
            title="Ostatnie działania"
            action={
              <Link href={agentHref(a.id, 'activity')} className={more}>
                Cała historia
              </Link>
            }
          >
            <RecentActivity agentId={a.id} />
          </Card>
        </div>

        <div className="grid min-w-0 gap-4">
          <Card title="Stan agenta">
            {issues.length ? (
              <ul className="grid gap-2.5 text-[13px]">
                {issues.map((i) => (
                  <li key={i.id} className="flex gap-2.5">
                    <span className={cx('mt-0.5 shrink-0 [&_svg]:size-4', ISSUE_TONE[i.tone])}>{i.icon}</span>
                    <span className="min-w-0">
                      {i.text}
                      <Link href={i.href} className="block text-xs font-medium text-blue hover:underline">
                        {i.action}
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-[13px]">
                <span className="text-green [&_svg]:size-4">{Icons.checkCircle}</span> Wszystko działa: klucze
                ważne, webhooki dostarczane.
              </p>
            )}
          </Card>
          <Card
            title="Dostęp"
            action={
              <Link href={agentHref(a.id, 'access')} className={more}>
                Edytuj
              </Link>
            }
          >
            <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="text-sub">Uprawnienia</dt>
              <dd>{permissionsSummary(a.permissions)}</dd>
              <dt className="text-sub">Zakres</dt>
              <dd>{scopeSummary(a.scope)}</dd>
              <dt className="text-sub">Tryb zapisu</dt>
              <dd>{a.mode === 'draft' ? 'Draft: zmiany jako propozycje' : 'Pełny: zmiany od razu'}</dd>
            </dl>
          </Card>
          <Card
            title="Klucze"
            action={
              <Link href={agentHref(a.id, 'keys')} className={more}>
                Zarządzaj
              </Link>
            }
          >
            {keys.length ? (
              <ul className="grid gap-2 text-[13px]">
                {keys.map((k) => (
                  <li key={k.id} className="flex items-center gap-2">
                    <span className="font-mono text-xs">{k.prefix}…</span>
                    <span className="min-w-0 flex-1 truncate">{k.name || 'bez nazwy'}</span>
                    {expiringSoon(k) ? (
                      <Lozenge tone="amber">
                        {plural(Math.max(daysLeft(k)!, 0), ['dzień', 'dni', 'dni'])}
                      </Lozenge>
                    ) : (
                      <KeyStatus status={k.status} />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-sub">Brak aktywnych kluczy.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
