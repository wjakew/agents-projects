'use client';

import type { AgentMode } from '@ap/shared';
import {
  type AgentDto,
  type AgentPermissions,
  type CreatedAgentDto,
  DEFAULT_AGENT_PERMISSIONS,
  permissionsSummary,
  scopeSummary,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { Alert, Avatar, Button, Field, Input, Lozenge, Modal, PageHeader, Spinner } from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import {
  AgentStatus,
  type Expiry,
  ExpirySelect,
  PermissionMatrix,
  ScopeEditor,
  type ScopeState,
  SecretReveal,
  WriteModeEditor,
} from './agent-forms';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';

const EMPTY_SCOPE: ScopeState = { mode: 'projects', projectKeys: [], leadId: null, standalone: true };

function CreateAgentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissions, setPermissions] = useState<AgentPermissions>(DEFAULT_AGENT_PERMISSIONS);
  const [scope, setScope] = useState<ScopeState>(EMPTY_SCOPE);
  const [expiry, setExpiry] = useState<Expiry>(90);
  const [mode, setMode] = useState<AgentMode>('full');
  const m = useMutation({
    mutationFn: () =>
      api<CreatedAgentDto>('/agents', {
        body: { name, description, permissions, scope, mode, keyExpiresInDays: expiry },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agents'] }),
  });
  const close = () => {
    onOpenChange(false);
    // Czyścimy dopiero po zamknięciu, żeby klucz nie mignął w pustym formularzu.
    window.setTimeout(() => {
      m.reset();
      setName('');
      setDescription('');
      setPermissions(DEFAULT_AGENT_PERMISSIONS);
      setScope(EMPTY_SCOPE);
      setExpiry(90);
      setMode('full');
    }, 200);
  };
  const err = m.error instanceof ApiError ? m.error : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };

  if (m.data)
    return (
      <Modal
        open={open}
        onOpenChange={(o) => !o && close()}
        title={`Klucz API: ${m.data.agent.name}`}
        footer={
          <>
            <Link href={`/admin/agents/${m.data.agent.id}`} className="px-3 py-1.5 text-blue hover:underline">
              Szczegóły agenta
            </Link>
            <Button variant="primary" onClick={close}>
              Gotowe
            </Button>
          </>
        }
      >
        <SecretReveal secret={m.data.secret} />
      </Modal>
    );

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Nowy agent"
      footer={
        <>
          <Button variant="subtle" onClick={close}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="agent-form" busy={m.isPending}>
            Utwórz i wygeneruj klucz
          </Button>
        </>
      }
    >
      <form id="agent-form" onSubmit={submit} noValidate>
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <Field label="Nazwa *" error={err?.fieldErrors.name}>
          {(id, d) => (
            <Input
              id={id}
              required
              autoFocus
              autoComplete="off"
              placeholder="np. Hermes"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!!err?.fieldErrors.name}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field label="Opis" error={err?.fieldErrors.description}>
          {(id, d) => (
            <Input
              id={id}
              placeholder="Do czego służy agent"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-describedby={d}
            />
          )}
        </Field>
        <p className="mb-1.5 text-xs font-semibold text-sub">Uprawnienia</p>
        <div className="mb-4">
          <PermissionMatrix value={permissions} onChange={setPermissions} />
        </div>
        <ScopeEditor value={scope} onChange={setScope} error={err?.fieldErrors['scope.leadId']} />
        <WriteModeEditor value={mode} onChange={setMode} />
        <Field label="Ważność klucza" hint="Klucz można w każdej chwili odwołać.">
          {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
        </Field>
      </form>
    </Modal>
  );
}

export function AgentsAdmin() {
  const [open, setOpen] = useState(false);
  const agents = useQuery({ queryKey: ['agents'], queryFn: () => api<AgentDto[]>('/agents') });
  return (
    <>
      <PageHeader
        crumb="Administracja"
        title="Agenci i klucze API"
        actions={
          <>
            <a
              href="/api/v1/docs"
              target="_blank"
              rel="noreferrer"
              className="px-2 py-1.5 text-blue hover:underline"
            >
              Dokumentacja API
            </a>
            <Button variant="primary" onClick={() => setOpen(true)}>
              + Nowy agent
            </Button>
          </>
        }
      />
      <p className="mb-4 max-w-2xl text-sub">
        Agent to tożsamość z własnymi uprawnieniami i zakresem projektów. Klucze API dziedziczą uprawnienia
        agenta; każdą zmianę zrobioną kluczem widać w Aktywności z plakietką agenta.
      </p>
      {agents.error ? <Alert>{agents.error.message}</Alert> : null}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Agent</th>
              <th className={th}>Uprawnienia</th>
              <th className={th}>Zakres</th>
              <th className={th}>Klucze</th>
              <th className={th}>Ostatnio aktywny</th>
              <th className={`${th} text-right`}>Wywołania 24 h</th>
              <th className={`${th} text-right`}>Zmiany 24 h</th>
              <th className={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {agents.isPending ? (
              <tr>
                <td className={`${td} py-8 text-center text-sub`} colSpan={8}>
                  <Spinner /> Ładowanie…
                </td>
              </tr>
            ) : null}
            {agents.data?.length === 0 ? (
              <tr>
                <td className={`${td} py-8 text-center text-sub`} colSpan={8}>
                  Nie ma jeszcze agentów. Utwórz pierwszego, np. Hermesa.
                </td>
              </tr>
            ) : null}
            {agents.data?.map((a) => {
              const active = a.keys.filter((k) => k.status === 'active').length;
              return (
                <tr key={a.id} className="hover:bg-soft">
                  <td className={td}>
                    <Link href={`/admin/agents/${a.id}`} className="flex items-center gap-2.5">
                      <Avatar name={a.name} color="var(--agent)" size={28} />
                      <span className="min-w-0">
                        <span className="block font-semibold text-blue hover:underline">{a.name}</span>
                        <span className="block max-w-xs truncate text-xs text-sub">
                          {a.description || (a.owner ? `Właściciel: ${a.owner.name}` : 'Bez opisu')}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td className={`${td} text-[13px]`}>{permissionsSummary(a.permissions)}</td>
                  <td className={`${td} text-[13px]`}>{scopeSummary(a.scope)}</td>
                  <td className={`${td} whitespace-nowrap`}>
                    {active} {active === 1 ? 'aktywny' : 'aktywne'}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{a.lastSeenAt ? ago(a.lastSeenAt) : 'nigdy'}</td>
                  <td className={`${td} text-right whitespace-nowrap tabular-nums`}>
                    {a.calls24h}
                    {a.errors24h ? (
                      <span className="ml-1.5 text-xs text-red">
                        {a.errors24h} {a.errors24h === 1 ? 'błąd' : 'błędy'}
                      </span>
                    ) : null}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{a.changes24h}</td>
                  <td className={td}>
                    <AgentStatus status={a.status} />
                    {a.mode === 'draft' ? (
                      <span className="ml-1">
                        <Lozenge tone="agent">Draft</Lozenge>
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <CreateAgentDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
