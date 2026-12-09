'use client';

import type {
  AgentDto,
  AgentMode,
  AgentPermissions,
  ApiKeyDto,
  CreatedKeyDto,
  UpdateAgentInput,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import {
  Alert,
  Avatar,
  Button,
  Field,
  Input,
  Lozenge,
  Modal,
  PageHeader,
  Select,
  Spinner,
} from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { usePrincipals } from '@/lib/queries';
import {
  AgentStatus,
  type Expiry,
  ExpirySelect,
  fmtDay,
  KeyStatus,
  PermissionMatrix,
  ScopeEditor,
  type ScopeState,
  SecretReveal,
  sectionTitle,
  WriteModeEditor,
} from '../agent-forms';
import { AgentUsage } from './agent-usage';
import { AgentWebhooks } from './agent-webhooks';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';

const toScope = (a: AgentDto): ScopeState => ({
  mode: a.scope.mode,
  projectKeys: a.scope.projects.map((p) => p.key),
  leadId: a.scope.lead?.id ?? null,
  standalone: a.scope.standalone,
});

function NewKeyDialog({
  agent,
  open,
  onOpenChange,
}: {
  agent: AgentDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<Expiry>(90);
  const m = useMutation({
    mutationFn: () =>
      api<CreatedKeyDto>(`/agents/${agent.id}/keys`, { body: { name, expiresInDays: expiry } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agent', agent.id] }),
  });
  const close = () => {
    onOpenChange(false);
    window.setTimeout(() => {
      m.reset();
      setName('');
      setExpiry(90);
    }, 200);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      title={m.data ? 'Nowy klucz API' : `Nowy klucz dla: ${agent.name}`}
      footer={
        m.data ? (
          <Button variant="primary" onClick={close}>
            Gotowe
          </Button>
        ) : (
          <>
            <Button variant="subtle" onClick={close}>
              Anuluj
            </Button>
            <Button variant="primary" type="submit" form="key-form" busy={m.isPending}>
              Wygeneruj klucz
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <SecretReveal secret={m.data.secret} />
      ) : (
        <form id="key-form" onSubmit={submit} noValidate>
          {m.error ? <Alert>{m.error.message}</Alert> : null}
          <Field label="Nazwa" hint="Np. serwer, na którym działa agent.">
            {(id, d) => (
              <Input
                id={id}
                autoFocus
                autoComplete="off"
                placeholder="np. produkcja"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-describedby={d}
              />
            )}
          </Field>
          <Field label="Ważność">
            {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
          </Field>
          <p className="text-[13px] text-sub">Klucz dziedziczy uprawnienia i zakres agenta.</p>
        </form>
      )}
    </Modal>
  );
}

const GRACE: { h: 0 | 1 | 24 | 168; label: string }[] = [
  { h: 24, label: '24 godziny' },
  { h: 1, label: '1 godzina' },
  { h: 168, label: '7 dni' },
  { h: 0, label: 'Bez okresu przejściowego (odwołaj od razu)' },
];

/** Rotacja: nowy klucz z tą samą nazwą i listą IP; stary działa jeszcze przez okres przejściowy. */
function RotateKeyDialog({
  agent,
  k,
  onClose,
}: {
  agent: AgentDto;
  k: ApiKeyDto | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [grace, setGrace] = useState<0 | 1 | 24 | 168>(24);
  const [expiry, setExpiry] = useState<Expiry>(90);
  const m = useMutation({
    mutationFn: () =>
      api<CreatedKeyDto>(`/agents/${agent.id}/keys/${k!.id}/rotate`, {
        body: { graceHours: grace, expiresInDays: expiry },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agent', agent.id] }),
  });
  const close = () => {
    onClose();
    window.setTimeout(() => {
      m.reset();
      setGrace(24);
      setExpiry(90);
    }, 200);
  };
  return (
    <Modal
      open={!!k}
      onOpenChange={(o) => !o && close()}
      title={m.data ? 'Nowy klucz API' : `Rotacja klucza ${k?.prefix ?? ''}…`}
      footer={
        m.data ? (
          <Button variant="primary" onClick={close}>
            Gotowe
          </Button>
        ) : (
          <>
            <Button variant="subtle" onClick={close}>
              Anuluj
            </Button>
            <Button variant="primary" busy={m.isPending} onClick={() => m.mutate()}>
              Wygeneruj nowy klucz
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <>
          <SecretReveal secret={m.data.secret} />
          {grace ? (
            <p className="mt-3 text-[13px] text-sub">
              Stary klucz {k?.prefix}… działa jeszcze przez {GRACE.find((g) => g.h === grace)?.label}. Podmień
              klucz w konfiguracji agenta przed tym terminem.
            </p>
          ) : null}
        </>
      ) : (
        <>
          {m.error ? <Alert>{m.error.message}</Alert> : null}
          <p className="mb-3 text-[13px]">
            Nowy klucz dostanie nazwę „{k?.name || 'bez nazwy'}” i tę samą listę adresów IP.
          </p>
          <Field label="Stary klucz działa jeszcze przez">
            {(id) => (
              <Select
                id={id}
                value={grace}
                onChange={(e) => setGrace(Number(e.target.value) as typeof grace)}
              >
                {GRACE.map((g) => (
                  <option key={g.h} value={g.h}>
                    {g.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Ważność nowego klucza">
            {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
          </Field>
        </>
      )}
    </Modal>
  );
}

/** Lista dozwolonych adresów: po jednym IP albo zakresie CIDR w wierszu, pusta = dowolny adres. */
function IpDialog({ agent, k, onClose }: { agent: AgentDto; k: ApiKeyDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  useEffect(() => {
    if (k) setText(k.allowedIps.join('\n'));
  }, [k]);
  const m = useMutation({
    mutationFn: () =>
      api<AgentDto>(`/agents/${agent.id}/keys/${k!.id}`, {
        method: 'PATCH',
        body: { allowedIps: text.split(/[\s,]+/).filter(Boolean) },
      }),
    onSuccess: (next) => {
      qc.setQueryData(['agent', agent.id], next);
      onClose();
      m.reset();
    },
  });
  const err = m.error instanceof ApiError ? m.error : null;
  const fieldErr = err
    ? Object.entries(err.fieldErrors).find(([p]) => p.startsWith('allowedIps'))?.[1]
    : undefined;
  return (
    <Modal
      open={!!k}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          m.reset();
        }
      }}
      title={`Dozwolone adresy IP: ${k?.prefix ?? ''}…`}
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>
            Anuluj
          </Button>
          <Button variant="primary" busy={m.isPending} onClick={() => m.mutate()}>
            Zapisz
          </Button>
        </>
      }
    >
      {err && !fieldErr ? <Alert>{err.message}</Alert> : null}
      <Field
        label="Adresy i zakresy"
        error={fieldErr}
        hint="Po jednym w wierszu, np. 203.0.113.7 albo 10.20.0.0/16. Pusta lista: klucz działa z każdego adresu."
      >
        {(id, d) => (
          <textarea
            id={id}
            rows={5}
            aria-describedby={d}
            aria-invalid={!!fieldErr}
            className="w-full rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 font-mono text-[13px] outline-none focus:border-blue"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
    </Modal>
  );
}

const WEEK = 7 * 86_400_000;
const expiringSoon = (k: ApiKeyDto) =>
  k.status === 'active' && !!k.expiresAt && new Date(k.expiresAt).getTime() - Date.now() < WEEK;

export function AgentDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['agent', id],
    queryFn: () => api<AgentDto>(`/agents/${id}`),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
  });
  const a = q.data;
  const people = usePrincipals();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<AgentPermissions | null>(null);
  const [scope, setScope] = useState<ScopeState | null>(null);
  const [mode, setMode] = useState<AgentMode>('full');
  const [keyOpen, setKeyOpen] = useState(false);
  const [rotating, setRotating] = useState<ApiKeyDto | null>(null);
  const [ipKey, setIpKey] = useState<ApiKeyDto | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Formularz startuje z danych serwera i wraca do nich po zapisie.
  useEffect(() => {
    if (!a) return;
    setName(a.name);
    setDescription(a.description);
    setOwnerId(a.owner?.id ?? null);
    setPermissions(a.permissions);
    setScope(toScope(a));
    setMode(a.mode);
  }, [a]);

  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ['agents'] });
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  };
  const save = useMutation({
    mutationFn: (body: UpdateAgentInput) => api<AgentDto>(`/agents/${id}`, { method: 'PATCH', body }),
    onSuccess: (next, body) => {
      qc.setQueryData(['agent', id], next);
      done(
        body.status ? (body.status === 'active' ? 'Agent wznowiony' : 'Agent wstrzymany') : 'Zapisano zmiany',
      );
    },
  });
  const revoke = useMutation({
    mutationFn: (keyId: string) => api(`/agents/${id}/keys/${keyId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agent', id] });
      done('Klucz odwołany');
    },
  });

  if (q.isPending)
    return (
      <p className="py-8 text-center text-sub">
        <Spinner /> Ładowanie…
      </p>
    );
  if (!a || !permissions || !scope) return <Alert>{q.error?.message ?? 'Nie znaleziono agenta'}</Alert>;

  const err = save.error instanceof ApiError ? save.error : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name, description, ownerId, permissions, scope, mode });
  };
  const suspended = a.status === 'suspended';

  return (
    <>
      <PageHeader
        crumb="Administracja / Agenci i klucze API"
        title={a.name}
        actions={
          <>
            <AgentStatus status={a.status} />
            <Button
              variant={suspended ? 'primary' : 'default'}
              busy={save.isPending && !!save.variables?.status}
              onClick={() => save.mutate({ status: suspended ? 'active' : 'suspended' })}
            >
              {suspended ? 'Wznów agenta' : 'Wstrzymaj agenta'}
            </Button>
          </>
        }
      />
      <p className="mb-4 text-[13px]">
        <Link href="/admin/agents" className="text-blue hover:underline">
          ← Wszyscy agenci
        </Link>
        <span className="text-sub">
          {' · '}ostatnio aktywny {a.lastSeenAt ? ago(a.lastSeenAt) : 'nigdy'} · w ostatnich 24 h:{' '}
          {a.calls24h} wywołań, {a.changes24h} zmian
        </span>
      </p>
      {suspended ? (
        <Alert tone="amber">Agent jest wstrzymany: wszystkie jego klucze dostają odpowiedź 401.</Alert>
      ) : null}
      {toast ? <Alert tone="green">{toast}</Alert> : null}
      {revoke.error ? <Alert>{revoke.error.message}</Alert> : null}
      {a.keys.some(expiringSoon) ? (
        <Alert tone="amber">
          Klucz tego agenta wygasa w ciągu 7 dni. Zrób rotację, żeby agent nie stracił dostępu.
        </Alert>
      ) : null}

      <AgentUsage agentId={a.id} />
      <h2 className={sectionTitle}>Ustawienia</h2>

      <form onSubmit={submit} noValidate className="max-w-2xl">
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <div className="flex items-start gap-3">
          <Avatar name={a.name} color="var(--agent)" size={40} />
          <div className="min-w-0 flex-1">
            <Field label="Nazwa *" error={err?.fieldErrors.name}>
              {(fid, d) => (
                <Input
                  id={fid}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={!!err?.fieldErrors.name}
                  aria-describedby={d}
                />
              )}
            </Field>
          </div>
        </div>
        <Field label="Opis" error={err?.fieldErrors.description}>
          {(fid, d) => (
            <Input
              id={fid}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field label="Właściciel" hint="Osoba odpowiedzialna za agenta.">
          {(fid, d) => (
            <Select
              id={fid}
              aria-describedby={d}
              value={ownerId ?? ''}
              onChange={(e) => setOwnerId(e.target.value || null)}
            >
              <option value="">Brak</option>
              {people.data
                ?.filter((p) => p.kind === 'user')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <p className="mb-1.5 text-xs font-semibold text-sub">Uprawnienia</p>
        <div className="mb-4">
          <PermissionMatrix value={permissions} onChange={setPermissions} />
        </div>
        <ScopeEditor value={scope} onChange={setScope} error={err?.fieldErrors['scope.leadId']} />
        <WriteModeEditor value={mode} onChange={setMode} />
        {a.pendingProposals ? (
          <Alert tone="amber">
            Oczekujące propozycje tego agenta: {a.pendingProposals}.{' '}
            <Link href="/proposals" className="font-medium text-blue hover:underline">
              Przejrzyj
            </Link>
          </Alert>
        ) : null}
        <Button variant="primary" type="submit" busy={save.isPending && !save.variables?.status}>
          Zapisz zmiany
        </Button>
      </form>

      <div className="flex items-center">
        <h2 className={sectionTitle}>Klucze API</h2>
        <span className="flex-1" />
        <Button className="mt-6" onClick={() => setKeyOpen(true)}>
          + Nowy klucz
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Klucz</th>
              <th className={th}>Nazwa</th>
              <th className={th}>Status</th>
              <th className={th}>Utworzony</th>
              <th className={th}>Wygasa</th>
              <th className={th}>Ostatnie użycie</th>
              <th className={th}>Adresy IP</th>
              <th className={th}>
                <span className="sr-only">Akcje</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {a.keys.map((k) => (
              <tr key={k.id} className="hover:bg-soft">
                <td className={`${td} font-mono text-[13px]`}>{k.prefix}…</td>
                <td className={td}>{k.name || '—'}</td>
                <td className={td}>
                  <KeyStatus status={k.status} />
                </td>
                <td className={`${td} whitespace-nowrap`}>{fmtDay(k.createdAt)}</td>
                <td className={`${td} whitespace-nowrap`}>
                  {k.revokedAt ? '—' : fmtDay(k.expiresAt)}
                  {expiringSoon(k) ? (
                    <span className="ml-1.5">
                      <Lozenge tone="amber">Wkrótce</Lozenge>
                    </span>
                  ) : null}
                  {k.rotatedFromId ? <span className="block text-xs text-sub">po rotacji</span> : null}
                </td>
                <td className={`${td} whitespace-nowrap`}>{k.lastUsedAt ? ago(k.lastUsedAt) : 'nigdy'}</td>
                <td className={`${td} font-mono text-xs`}>
                  {k.allowedIps.length ? (
                    k.allowedIps.join(', ')
                  ) : (
                    <span className="font-sans text-sub">dowolne</span>
                  )}
                </td>
                <td className={`${td} text-right whitespace-nowrap`}>
                  {k.status === 'active' ? (
                    <>
                      <Button variant="subtle" onClick={() => setIpKey(k)}>
                        Adresy IP
                      </Button>
                      <Button variant="subtle" onClick={() => setRotating(k)}>
                        Rotacja
                      </Button>
                    </>
                  ) : null}
                  {k.status === 'active' ? (
                    <Button
                      variant="subtle"
                      disabled={revoke.isPending}
                      onClick={() => {
                        if (window.confirm(`Odwołać klucz ${k.prefix}…? Agent używający go dostanie 401.`))
                          revoke.mutate(k.id);
                      }}
                    >
                      Odwołaj
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AgentWebhooks agentId={a.id} />
      <NewKeyDialog agent={a} open={keyOpen} onOpenChange={setKeyOpen} />
      <RotateKeyDialog agent={a} k={rotating} onClose={() => setRotating(null)} />
      <IpDialog agent={a} k={ipKey} onClose={() => setIpKey(null)} />
    </>
  );
}
