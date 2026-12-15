'use client';

import {
  AGENT_ACTION_LABELS,
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCE_LABELS,
  AGENT_RESOURCES,
  type AgentAction,
  type AgentDto,
  type AgentMode,
  type AgentPermissions,
  type AgentResource,
  agentCapabilities,
  type PermissionsReportDto,
  type UpdateAgentInput,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import { Alert, AsideTitle, Button, Callout, cx, Input } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import {
  PermissionMatrix,
  PermissionPresets,
  ScopeEditor,
  type ScopeState,
  WriteModeEditor,
} from '../agent-forms';
import { useAgent } from './agent-data';

export const toScope = (a: AgentDto): ScopeState => ({
  mode: a.scope.mode,
  projectKeys: a.scope.projects.map((p) => p.key),
  leadId: a.scope.lead?.id ?? null,
  standalone: a.scope.standalone,
});
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

/** Podgląd, czy agent może wykonać akcję (na zapisanych ustawieniach), opcjonalnie na konkretnym obiekcie. */
function CheckAccess({ agentId }: { agentId: string }) {
  const [resource, setResource] = useState<AgentResource>('tasks');
  const [action, setAction] = useState<AgentAction>('update');
  const [object, setObject] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['agent-permissions', agentId, asked],
    queryFn: () => api<PermissionsReportDto>(`/agents/${agentId}/permissions?${asked}`),
    enabled: asked !== null,
  });
  const actions = AGENT_ALLOWED_ACTIONS[resource];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = new URLSearchParams({ check: `${resource}:${action}` });
    if (object.trim()) p.set('object', object.trim());
    setAsked(p.toString());
  };
  const c = q.data?.check;
  const ok = c ? c.allowed && c.inScope !== false : false;
  return (
    <form onSubmit={submit} className="grid gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Picker
          aria-label="Zasób"
          value={resource}
          onChange={(v) => {
            const r = v as AgentResource;
            setResource(r);
            if (!AGENT_ALLOWED_ACTIONS[r].includes(action)) setAction(AGENT_ALLOWED_ACTIONS[r][0]!);
          }}
          options={AGENT_RESOURCES.map((r) => ({ value: r, label: AGENT_RESOURCE_LABELS[r] }))}
        />
        <Picker
          aria-label="Akcja"
          value={action}
          onChange={(v) => setAction(v as AgentAction)}
          options={actions.map((x) => ({ value: x, label: AGENT_ACTION_LABELS[x] }))}
        />
      </div>
      <Input
        aria-label="Obiekt (opcjonalnie)"
        placeholder="Obiekt, np. WEB-12 (opcjonalnie)"
        value={object}
        onChange={(e) => setObject(e.target.value)}
      />
      <Button type="submit" busy={q.isFetching}>
        Sprawdź
      </Button>
      {q.error ? <p className="text-[13px] text-red">{q.error.message}</p> : null}
      {c ? (
        <div
          role="status"
          className={cx('rounded-[3px] px-3 py-2 text-[13px]', ok ? 'bg-greenbg' : 'bg-redbg')}
        >
          <span className={cx('font-semibold', ok ? 'text-green' : 'text-red')}>
            {ok ? 'Może' : 'Nie może'}
          </span>
          <span className="block text-ink">{c.reason}</span>
        </div>
      ) : null}
      <p className="text-xs text-sub">Sprawdza zapisane ustawienia, nie zmiany w formularzu.</p>
    </form>
  );
}

export function AgentAccess() {
  const a = useAgent();
  const qc = useQueryClient();
  const [permissions, setPermissions] = useState<AgentPermissions>(a.permissions);
  const [scope, setScope] = useState<ScopeState>(toScope(a));
  const [mode, setMode] = useState<AgentMode>(a.mode);
  const [saved, setSaved] = useState(false);

  // Po zapisie (albo zmianie z innej karty) formularz wraca do danych serwera.
  useEffect(() => {
    setPermissions(a.permissions);
    setScope(toScope(a));
    setMode(a.mode);
  }, [a]);

  const save = useMutation({
    mutationFn: (body: UpdateAgentInput) => api<AgentDto>(`/agents/${a.id}`, { method: 'PATCH', body }),
    onSuccess: (next) => {
      qc.setQueryData(['agent', a.id], next);
      qc.invalidateQueries({ queryKey: ['agents'] });
      qc.invalidateQueries({ queryKey: ['agent-audit', a.id] });
      qc.invalidateQueries({ queryKey: ['agent-permissions', a.id] });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 3500);
    },
  });
  const err = save.error instanceof ApiError ? save.error : null;
  const dirty = !same(permissions, a.permissions) || !same(scope, toScope(a)) || mode !== a.mode;
  const reset = () => {
    setPermissions(a.permissions);
    setScope(toScope(a));
    setMode(a.mode);
    save.reset();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ permissions, scope, mode });
  };
  const tools = agentCapabilities(permissions, { selfWebhooks: a.selfWebhooks }).filter(
    (c) => c.kind === 'mcp',
  );
  const allowed = tools.filter((c) => c.allowed);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <form onSubmit={submit} noValidate className="min-w-0">
        {saved ? <Alert tone="green">Zapisano zmiany dostępu</Alert> : null}
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <h2 className="mb-1 text-sm font-semibold">Uprawnienia</h2>
        <p className="mb-2.5 text-[13px] text-sub">Co agent może robić z każdym rodzajem danych.</p>
        <div className="mb-6">
          <PermissionPresets value={permissions} onChange={setPermissions} />
          <PermissionMatrix value={permissions} onChange={setPermissions} />
        </div>
        <ScopeEditor value={scope} onChange={setScope} error={err?.fieldErrors['scope.leadId']} />
        <WriteModeEditor value={mode} onChange={setMode} />
        {a.pendingProposals ? (
          <Callout tone="amber" title={`Propozycje czekające na decyzję: ${a.pendingProposals}`}>
            <Link href="/proposals" className="font-medium text-blue hover:underline">
              Przejrzyj propozycje
            </Link>
          </Callout>
        ) : null}
        <div
          className={cx(
            'sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-2 border-t border-line bg-bg px-1 py-3 max-md:bottom-[calc(56px+env(safe-area-inset-bottom))]',
            !dirty && 'border-transparent',
          )}
        >
          <span className="min-w-0 flex-1 text-[13px] text-sub">
            {dirty ? 'Masz niezapisane zmiany. Agent dostanie je przy następnym wywołaniu.' : 'Brak zmian'}
          </span>
          {dirty ? (
            <Button variant="subtle" onClick={reset}>
              Odrzuć
            </Button>
          ) : null}
          <Button variant="primary" type="submit" disabled={!dirty} busy={save.isPending}>
            Zapisz dostęp
          </Button>
        </div>
      </form>

      <aside className="grid min-w-0 gap-5 lg:sticky lg:top-4">
        <section className="rounded-lg border border-line px-4 py-3.5">
          <AsideTitle>Sprawdź dostęp</AsideTitle>
          <CheckAccess agentId={a.id} />
        </section>
        <section className="rounded-lg border border-line px-4 py-3.5">
          <AsideTitle>Co agent może {dirty ? 'po zapisie' : 'teraz'}</AsideTitle>
          <p className="mb-2 text-[13px] text-sub">
            Narzędzia MCP: {allowed.length} z {tools.length} dostępnych.
          </p>
          <ul className="grid gap-1.5 text-[13px]">
            {allowed.map((c) => (
              <li key={c.id} className="flex gap-2">
                <span className="mt-0.5 shrink-0 text-green [&_svg]:size-3.5">{Icons.check}</span>
                <span className="min-w-0">
                  {c.summary}
                  <code className="block truncate font-mono text-[11px] text-sub">{c.call}</code>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
