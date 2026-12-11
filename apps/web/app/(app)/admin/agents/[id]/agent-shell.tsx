'use client';

import type { AgentDto } from '@ap/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { Icons } from '@/components/icons';
import { Alert, Avatar, Button, cx, Lozenge, Spinner } from '@/components/ui';
import { ago } from '@/components/work';
import { api } from '@/lib/api';
import { ConnectWizard } from '../connect-wizard';
import { AgentProvider, agentHref, useAgentQuery } from './agent-data';

const TABS: { tab: string; label: string; count?: (a: AgentDto) => number }[] = [
  { tab: '', label: 'Przegląd' },
  { tab: 'activity', label: 'Aktywność' },
  { tab: 'usage', label: 'Użycie API' },
  { tab: 'access', label: 'Dostęp' },
  { tab: 'keys', label: 'Klucze', count: (a) => a.keys.filter((k) => k.status === 'active').length },
  { tab: 'webhooks', label: 'Webhooki', count: (a) => a.webhooks },
  { tab: 'settings', label: 'Ustawienia' },
];

/** Wstrzymanie i wznowienie agenta: wspólne dla nagłówka i Ustawień. */
export function useSuspend(a: AgentDto) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<AgentDto>(`/agents/${a.id}`, {
        method: 'PATCH',
        body: { status: a.status === 'suspended' ? 'active' : 'suspended' },
      }),
    onSuccess: (next) => {
      qc.setQueryData(['agent', a.id], next);
      qc.invalidateQueries({ queryKey: ['agents'] });
      qc.invalidateQueries({ queryKey: ['agent-audit', a.id] });
    },
  });
}

function Header({ a }: { a: AgentDto }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const suspend = useSuspend(a);
  const suspended = a.status === 'suspended';
  const base = agentHref(a.id);
  const current = pathname.slice(base.length).replace(/^\//, '').split('/')[0] ?? '';
  const connect = search.get('connect') === '1';
  const setConnect = (o: boolean) => {
    const p = new URLSearchParams(search);
    if (o) p.set('connect', '1');
    else p.delete('connect');
    const qs = p.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
  };

  return (
    <>
      <p className="mb-2.5 text-[13px] text-sub max-md:hidden">
        Administracja /{' '}
        <Link href="/admin/agents" className="hover:text-blue hover:underline">
          Agenci i klucze API
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3">
        <Avatar name={a.name} color="var(--agent)" size={48} />
        <div className="min-w-0 flex-[1_1_280px]">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.01em] max-md:text-xl">
              {a.name}
            </h1>
            <Lozenge tone={suspended ? 'red' : 'green'}>{suspended ? 'Wstrzymany' : 'Aktywny'}</Lozenge>
            {a.mode === 'draft' ? <Lozenge tone="agent">Tryb draft</Lozenge> : null}
          </div>
          <p className="mt-0.5 text-[13px] text-sub">
            {a.description ? `${a.description} · ` : ''}
            {a.owner ? `właściciel ${a.owner.name} · ` : ''}
            {a.lastSeenAt ? `ostatnio aktywny ${ago(a.lastSeenAt)}` : 'jeszcze się nie połączył'}
          </p>
        </div>
        <div className="flex gap-2 max-md:w-full">
          <Button className="max-md:flex-1" onClick={() => setConnect(true)}>
            {Icons.terminal} Połącz agenta
          </Button>
          <Button
            className="max-md:flex-1"
            variant={suspended ? 'primary' : 'default'}
            busy={suspend.isPending}
            onClick={() => suspend.mutate()}
          >
            {suspended ? 'Wznów agenta' : 'Wstrzymaj'}
          </Button>
        </div>
      </div>
      <nav
        aria-label="Sekcje agenta"
        className="mt-4 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] max-md:-mx-4 max-md:px-3"
      >
        {TABS.map((t) => {
          const on = t.tab === current;
          const n = t.count?.(a);
          return (
            <Link
              key={t.tab}
              href={agentHref(a.id, t.tab)}
              aria-current={on ? 'page' : undefined}
              className={cx(
                '-mb-px inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 font-medium whitespace-nowrap max-md:h-11',
                on ? 'border-blue text-blue' : 'border-transparent text-sub hover:text-ink',
              )}
            >
              {t.label}
              {n ? (
                <span className="rounded-full bg-soft px-1.5 text-xs leading-[18px] text-sub tabular-nums">
                  {n}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
      {suspend.error ? (
        <div className="mt-3">
          <Alert>{suspend.error.message}</Alert>
        </div>
      ) : null}
      {suspended ? (
        <div className="mt-4">
          <Alert tone="amber">Agent jest wstrzymany: wszystkie jego klucze dostają odpowiedź 401.</Alert>
        </div>
      ) : null}
      <ConnectWizard agent={a} open={connect} onOpenChange={setConnect} />
    </>
  );
}

/** Nagłówek agenta z zakładkami; każda zakładka to osobna strona pod /admin/agents/[id]/… */
export function AgentShell({ id, children }: { id: string; children: ReactNode }) {
  const q = useAgentQuery(id);
  if (q.isPending)
    return (
      <p className="py-8 text-center text-sub">
        <Spinner /> Ładowanie…
      </p>
    );
  if (!q.data)
    return (
      <>
        <Alert>{q.error?.message ?? 'Nie znaleziono agenta'}</Alert>
        <Link href="/admin/agents" className="text-blue hover:underline">
          ← Wszyscy agenci
        </Link>
      </>
    );
  return (
    <AgentProvider agent={q.data}>
      <div className="mx-auto max-w-[1180px]">
        <Header a={q.data} />
        <div className="pt-5">{children}</div>
      </div>
    </AgentProvider>
  );
}
