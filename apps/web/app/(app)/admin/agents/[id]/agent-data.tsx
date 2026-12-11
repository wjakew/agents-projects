'use client';

import type { AgentAuditEntryDto, AgentAuditPageDto, AgentDto, AgentUsageDto, ApiKeyDto } from '@ap/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext } from 'react';
import { Icons } from '@/components/icons';
import { ApiError, api } from '@/lib/api';

/* Wspólne dane strony agenta: agent z nagłówka trafia do zakładek przez kontekst. */

export function useAgentQuery(id: string) {
  return useQuery({
    queryKey: ['agent', id],
    queryFn: () => api<AgentDto>(`/agents/${id}`),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
  });
}

const AgentCtx = createContext<AgentDto | null>(null);

export function AgentProvider({ agent, children }: { agent: AgentDto; children: ReactNode }) {
  return <AgentCtx.Provider value={agent}>{children}</AgentCtx.Provider>;
}

/** Agent bieżącej strony (zawsze załadowany: zakładki renderują się dopiero po nagłówku). */
export function useAgent(): AgentDto {
  const a = useContext(AgentCtx);
  if (!a) throw new Error('useAgent poza AgentProvider');
  return a;
}

export type Days = 1 | 7 | 30;

export function useAgentUsage(agentId: string, days: Days) {
  return useQuery({
    queryKey: ['agent-usage', agentId, days],
    queryFn: () => api<AgentUsageDto>(`/agents/${agentId}/usage?days=${days}`),
    refetchInterval: 60_000,
  });
}

const DAY = 86_400_000;
export const daysLeft = (k: ApiKeyDto) =>
  k.expiresAt ? Math.ceil((new Date(k.expiresAt).getTime() - Date.now()) / DAY) : null;
export const expiringSoon = (k: ApiKeyDto) => {
  const d = daysLeft(k);
  return k.status === 'active' && d !== null && d <= 7;
};

export const agentHref = (id: string, tab = '') => `/admin/agents/${id}${tab ? `/${tab}` : ''}`;

export interface AgentIssue {
  id: string;
  tone: 'amber' | 'red' | 'agent' | 'blue';
  icon: ReactNode;
  text: string;
  action: string;
  href: string;
}

/** Co wymaga uwagi administratora, od najważniejszego. Pusta lista: agent działa normalnie. */
export function agentIssues(a: AgentDto): AgentIssue[] {
  const out: AgentIssue[] = [];
  const active = a.keys.filter((k) => k.status === 'active');
  if (a.status === 'suspended')
    out.push({
      id: 'suspended',
      tone: 'red',
      icon: Icons.lock,
      text: 'Agent jest wstrzymany: wszystkie jego klucze dostają 401',
      action: 'Ustawienia',
      href: agentHref(a.id, 'settings'),
    });
  else if (!active.length)
    out.push({
      id: 'no-key',
      tone: 'amber',
      icon: Icons.key,
      text: 'Agent nie ma aktywnego klucza',
      action: 'Utwórz klucz',
      href: agentHref(a.id, 'keys'),
    });
  else if (!a.lastSeenAt)
    out.push({
      id: 'waiting',
      tone: 'blue',
      icon: Icons.terminal,
      text: 'Agent czeka na pierwsze połączenie',
      action: 'Połącz agenta',
      href: `${agentHref(a.id)}?connect=1`,
    });
  for (const k of active.filter(expiringSoon)) {
    const d = daysLeft(k)!;
    out.push({
      id: `key-${k.id}`,
      tone: 'amber',
      icon: Icons.key,
      text: `Klucz ${k.name || `${k.prefix}…`} wygasa ${d <= 0 ? 'dziś' : d === 1 ? 'jutro' : `za ${d} dni`}`,
      action: 'Zrób rotację',
      href: agentHref(a.id, 'keys'),
    });
  }
  if (a.failedDeliveries24h)
    out.push({
      id: 'webhooks',
      tone: 'amber',
      icon: Icons.webhook,
      text: `Nieudane dostawy webhooków w ciągu doby: ${a.failedDeliveries24h}`,
      action: 'Zobacz dostawy',
      href: agentHref(a.id, 'webhooks'),
    });
  if (a.pendingProposals)
    out.push({
      id: 'proposals',
      tone: 'agent',
      icon: Icons.inbox,
      text: `Propozycje czekające na decyzję: ${a.pendingProposals}`,
      action: 'Przejrzyj',
      href: '/proposals',
    });
  return out;
}

export const nf = new Intl.NumberFormat('pl-PL');
export const pct = (part: number, total: number) =>
  total
    ? `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 }).format((part / total) * 100)}%`
    : '—';

export function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-line px-3.5 py-3">
      <div className="text-xs text-sub">{label}</div>
      <div className="mt-0.5 text-[22px] leading-7 font-semibold tabular-nums">{value}</div>
      {sub ? <div className="truncate text-xs text-sub">{sub}</div> : null}
    </div>
  );
}

/** Karta sekcji z tytułem i opcjonalnym linkiem po prawej. */
export function Card({
  title,
  action,
  children,
  className,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`min-w-0 rounded-lg border border-line px-4 py-3.5 ${className ?? ''}`}>
      <div className="mb-2.5 flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const AUDIT_FIELDS: Record<string, string> = {
  name: 'nazwa',
  description: 'opis',
  ownerId: 'właściciel',
  permissions: 'uprawnienia',
  scope: 'zakres',
  mode: 'tryb zapisu',
};
const s = (v: unknown) => (typeof v === 'string' ? v : '');

/** Opis zmiany konfiguracji agenta z dziennika (agent.*, webhook.*). */
export function describeAudit(e: AgentAuditEntryDto): string {
  const d = e.data;
  const key = s(d.prefix) ? `${s(d.prefix)}…` : '';
  switch (e.type) {
    case 'agent.created':
      return 'Utworzenie agenta';
    case 'agent.updated': {
      const fields = Object.keys(d)
        .filter((k) => k in AUDIT_FIELDS)
        .map((k) => AUDIT_FIELDS[k]);
      const mode = d.mode === 'draft' ? ' (tryb draft)' : d.mode === 'full' ? ' (pełny zapis)' : '';
      return fields.length ? `Zmiana: ${fields.join(', ')}${mode}` : 'Zmiana ustawień';
    }
    case 'agent.suspended':
      return 'Agent wstrzymany';
    case 'agent.active':
      return 'Agent wznowiony';
    case 'agent.key_created':
      return `Nowy klucz ${key}`;
    case 'agent.key_rotated':
      return `Rotacja klucza: nowy ${key}`;
    case 'agent.key_updated':
      return Array.isArray(d.allowedIps)
        ? `Adresy IP klucza ${key}: ${d.allowedIps.length ? d.allowedIps.join(', ') : 'dowolne'}`
        : `Zmiana klucza ${key}`;
    case 'agent.key_revoked':
      return `Odwołany klucz ${key}${d.bulk ? ' (wszystkie naraz)' : ''}`;
    case 'webhook.created':
      return `Nowy webhook ${s(d.url)}`;
    case 'webhook.updated':
      return 'Zmiana webhooka';
    case 'webhook.deleted':
      return `Usunięty webhook ${s(d.url)}`;
    case 'webhook.secret_rotated':
      return 'Nowy sekret webhooka';
    default:
      return e.type;
  }
}

export const AUDIT_PAGE = 30;

export function useAgentAudit(agentId: string, limit = AUDIT_PAGE) {
  return useInfiniteQuery({
    queryKey: ['agent-audit', agentId, limit],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<AgentAuditPageDto>(
        `/agents/${agentId}/audit?limit=${limit}${pageParam ? `&before=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
}
