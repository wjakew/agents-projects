'use client';

import {
  type AgentDto,
  type AgentMode,
  type AgentPermissions,
  type ApiKeyDto,
  type CreatedKeyDto,
  permissionsSummary,
  scopeSummary,
  type UpdateAgentInput,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import {
  Alert,
  AsideTitle,
  Avatar,
  Button,
  Callout,
  ConfirmDialog,
  cx,
  DialogSection,
  Field,
  Input,
  Lozenge,
  Modal,
  PageHeader,
  plural,
  type RadioCardOption,
  RadioCards,
  Spinner,
  SummaryList,
} from '@/components/ui';
import { ago, emptyPersonOption, principalOptions } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { usePrincipals } from '@/lib/queries';
import {
  AgentStatus,
  type Expiry,
  ExpirySelect,
  expiryLabel,
  fmtDay,
  KeyStatus,
  PermissionMatrix,
  PermissionPresets,
  ScopeEditor,
  type ScopeState,
  SecretReveal,
  sectionTitle,
  WriteModeEditor,
} from '../agent-forms';
import { AgentConnectPanel } from '../agent-onboarding';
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
  const active = agent.keys.filter((k) => k.status === 'active').length;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      size={m.data ? 'lg' : 'md'}
      tone={m.data ? 'green' : 'agent'}
      icon={m.data ? Icons.checkCircle : Icons.key}
      title={m.data ? 'Klucz API wygenerowany' : 'Nowy klucz API'}
      description={
        m.data
          ? `Klucz agenta ${agent.name}. Skopiuj go przed zamknięciem okna.`
          : `Dodatkowy klucz agenta ${agent.name}, np. dla drugiego serwera albo środowiska testowego.`
      }
      footerNote={m.data ? 'Klucz możesz w każdej chwili odwołać' : `Aktywne klucze tego agenta: ${active}`}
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
              {Icons.key} Wygeneruj klucz
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <SecretReveal secret={m.data.secret} agent={agent} />
      ) : (
        <form id="key-form" onSubmit={submit} noValidate>
          {m.error ? <Alert>{m.error.message}</Alert> : null}
          <Field label="Nazwa" hint="Żeby odróżnić klucze, np. serwer albo środowisko.">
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
          <Field label="Ważność" hint="Na 7 dni przed wygaśnięciem właściciel agenta dostanie e-mail.">
            {(id, d) => (
              <span aria-describedby={d}>
                <ExpirySelect id={id} value={expiry} onChange={setExpiry} />
              </span>
            )}
          </Field>
          <div className="rounded-lg border border-line bg-side px-3.5 py-3">
            <p className="mb-2 text-xs font-semibold text-sub">Klucz dziedziczy z agenta</p>
            <SummaryList
              items={[
                ['Uprawnienia', permissionsSummary(agent.permissions)],
                ['Zakres', scopeSummary(agent.scope)],
                ['Tryb', agent.mode === 'draft' ? 'Draft' : 'Pełny'],
              ]}
            />
          </div>
        </form>
      )}
    </Modal>
  );
}

const GRACE: RadioCardOption<0 | 1 | 24 | 168>[] = [
  { value: 1, label: '1 godzina', description: 'Gdy podmienisz klucz od razu.' },
  { value: 24, label: '24 godziny', description: 'Zalecane: czas na wdrożenie konfiguracji.' },
  { value: 168, label: '7 dni', description: 'Dla agentów aktualizowanych rzadko.' },
  { value: 0, label: 'Od razu', description: 'Stary klucz przestanie działać natychmiast.' },
];
const fmtWhen = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });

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
  const oldEnds = grace ? fmtWhen.format(new Date(Date.now() + grace * 3_600_000)) : 'od razu';
  return (
    <Modal
      open={!!k}
      onOpenChange={(o) => !o && close()}
      size="lg"
      tone={m.data ? 'green' : 'blue'}
      icon={m.data ? Icons.checkCircle : Icons.refresh}
      title={m.data ? 'Nowy klucz wygenerowany' : `Rotacja klucza ${k?.prefix ?? ''}…`}
      description={
        m.data
          ? 'Podmień klucz w konfiguracji agenta, zanim stary przestanie działać.'
          : `Nowy klucz dostanie nazwę „${k?.name || 'bez nazwy'}” i tę samą listę adresów IP. Przez okres przejściowy działają oba.`
      }
      footerNote={m.data ? `Stary klucz działa ${grace ? `do ${oldEnds}` : 'już nie działa'}` : null}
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
              {Icons.refresh} Zrotuj klucz
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <SecretReveal secret={m.data.secret} agent={agent} />
      ) : (
        <>
          {m.error ? <Alert>{m.error.message}</Alert> : null}
          <DialogSection title="Okres przejściowy" description="Jak długo stary klucz ma jeszcze działać.">
            <RadioCards
              legend="Okres przejściowy"
              hideLegend
              columns={2}
              value={grace}
              onChange={setGrace}
              options={GRACE}
            />
          </DialogSection>
          <DialogSection title="Nowy klucz">
            <Field label="Ważność nowego klucza">
              {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
            </Field>
          </DialogSection>
          <div className="rounded-lg border border-line bg-side px-3.5 py-3">
            <p className="mb-2.5 text-xs font-semibold text-sub">Co się stanie</p>
            <ol className="relative grid gap-3 border-l-2 border-line pl-4 text-[13px]">
              <li>
                <span className="absolute -left-[5px] mt-1.5 size-2 rounded-full bg-blue" />
                <span className="font-medium">Teraz:</span> powstaje nowy klucz, ważny {expiryLabel(expiry)}.
              </li>
              <li>
                <span className="absolute -left-[5px] mt-1.5 size-2 rounded-full bg-amber" />
                <span className="font-medium">Okres przejściowy:</span>{' '}
                {grace ? `oba klucze działają do ${oldEnds}.` : 'brak, stary klucz od razu dostaje 401.'}
              </li>
              <li>
                <span className="absolute -left-[5px] mt-1.5 size-2 rounded-full bg-red" />
                <span className="font-medium">Potem:</span> stary klucz {k?.prefix}… jest odwołany; agent
                używający go dostaje 401.
              </li>
            </ol>
            {k?.lastUsedAt ? (
              <p className="mt-3 text-xs text-sub">Stary klucz był ostatnio użyty {ago(k.lastUsedAt)}.</p>
            ) : null}
          </div>
        </>
      )}
    </Modal>
  );
}

const IP_RE = /^(\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?|[0-9a-f:]+:[0-9a-f:]*(\/\d{1,3})?)$/i;

/** Lista dozwolonych adresów: po jednym IP albo zakresie CIDR w wierszu, pusta = dowolny adres. */
function IpDialog({ agent, k, onClose }: { agent: AgentDto; k: ApiKeyDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  useEffect(() => {
    if (k) setText(k.allowedIps.join('\n'));
  }, [k]);
  const entries = text.split(/[\s,]+/).filter(Boolean);
  const invalid = entries.filter((e) => !IP_RE.test(e));
  const m = useMutation({
    mutationFn: () =>
      api<AgentDto>(`/agents/${agent.id}/keys/${k!.id}`, {
        method: 'PATCH',
        body: { allowedIps: entries },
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
      size="lg"
      icon={Icons.globe}
      title={`Dozwolone adresy IP: ${k?.prefix ?? ''}…`}
      description="Klucz zadziała tylko z podanych adresów. Żądania z innych dostaną 403 i trafią do błędów agenta."
      aside={
        <>
          <AsideTitle>Po zapisaniu</AsideTitle>
          {entries.length ? (
            <ul className="grid gap-1.5" aria-label="Adresy po zapisaniu">
              {entries.map((e, n) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: ten sam adres może wystąpić dwa razy
                  key={`${e}-${n}`}
                  className={cx(
                    'flex items-center gap-2 rounded-md border px-2 py-1 font-mono text-xs',
                    IP_RE.test(e) ? 'border-line bg-bg' : 'border-red/40 bg-redbg text-red',
                  )}
                >
                  {IP_RE.test(e) ? <span className="text-green">{Icons.check}</span> : Icons.warn}
                  <span className="min-w-0 break-all">{e}</span>
                  {e.includes('/') ? (
                    <span className="ml-auto font-sans text-[10px] text-sub">zakres</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-md bg-amberbg px-2.5 py-2 text-xs leading-relaxed">
              Pusta lista: klucz działa z każdego adresu.
            </p>
          )}
          {k?.allowedIps.length ? (
            <p className="mt-4 text-xs text-sub">
              Obecnie zapisane: {plural(k.allowedIps.length, ['wpis', 'wpisy', 'wpisów'])}.
            </p>
          ) : null}
        </>
      }
      footerNote={
        invalid.length
          ? `Do poprawy: ${plural(invalid.length, ['wpis', 'wpisy', 'wpisów'])}`
          : plural(entries.length, ['wpis', 'wpisy', 'wpisów'])
      }
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>
            Anuluj
          </Button>
          <Button
            variant="primary"
            busy={m.isPending}
            disabled={invalid.length > 0}
            onClick={() => m.mutate()}
          >
            Zapisz listę
          </Button>
        </>
      }
    >
      {err && !fieldErr ? <Alert>{err.message}</Alert> : null}
      <Field
        label="Adresy i zakresy"
        error={fieldErr}
        hint="Po jednym w wierszu: pojedynczy adres (203.0.113.7) albo zakres CIDR (10.20.0.0/16). IPv6 też."
      >
        {(id, d) => (
          <textarea
            id={id}
            rows={8}
            aria-describedby={d}
            aria-invalid={!!fieldErr || invalid.length > 0}
            placeholder={'203.0.113.7\n10.20.0.0/16'}
            className="w-full rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 font-mono text-[13px] outline-none focus:border-blue"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
      <Callout tone="blue">
        Za proxy albo NAT agent wychodzi adresem bramy, nie serwera. Sprawdź adres w „Ostatnich błędach”
        agenta po pierwszym odrzuconym żądaniu.
      </Callout>
    </Modal>
  );
}

/** Odwołanie klucza: natychmiastowe i nieodwracalne. */
function RevokeKeyDialog({
  k,
  onClose,
  onConfirm,
  busy,
  error,
}: {
  k: ApiKeyDto | null;
  onClose: () => void;
  onConfirm: (k: ApiKeyDto) => void;
  busy: boolean;
  error?: string | null;
}) {
  return (
    <ConfirmDialog
      open={!!k}
      onOpenChange={(o) => !o && onClose()}
      icon={Icons.key}
      title={`Odwołać klucz ${k?.prefix ?? ''}…?`}
      description="Klucz przestanie działać od razu. Agent używający go dostanie 401."
      confirmLabel="Odwołaj klucz"
      irreversible
      busy={busy}
      error={error}
      onConfirm={() => k && onConfirm(k)}
    >
      {k ? (
        <div className="rounded-lg border border-line bg-side px-3.5 py-3">
          <SummaryList
            items={[
              ['Nazwa', k.name || 'bez nazwy'],
              ['Utworzony', fmtDay(k.createdAt)],
              ['Ostatnio użyty', k.lastUsedAt ? ago(k.lastUsedAt) : 'nigdy'],
              ['Adresy IP', k.allowedIps.length ? k.allowedIps.join(', ') : 'dowolne'],
            ]}
          />
        </div>
      ) : null}
      {k?.lastUsedAt && Date.now() - new Date(k.lastUsedAt).getTime() < 86_400_000 ? (
        <Callout tone="amber" title="Klucz był używany w ciągu ostatniej doby">
          Jeśli agent nadal działa, rozważ rotację z okresem przejściowym.
        </Callout>
      ) : null}
    </ConfirmDialog>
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
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);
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
      setRevoking(null);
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
        keepTitle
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

      <AgentConnectPanel agent={a} onNewKey={() => setKeyOpen(true)} />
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
            <Picker
              id={fid}
              aria-describedby={d}
              searchPlaceholder="Szukaj osoby…"
              value={ownerId ?? ''}
              onChange={(v) => setOwnerId(v || null)}
              options={[emptyPersonOption('Brak'), ...principalOptions(people.data, { kind: 'user' })]}
            />
          )}
        </Field>
        <p className="mb-1.5 text-xs font-semibold text-sub">Uprawnienia</p>
        <div className="mb-4">
          <PermissionPresets value={permissions} onChange={setPermissions} />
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
        <table className="ap-stack w-full border-collapse">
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
                <td data-label="Nazwa" className={td}>
                  {k.name || '—'}
                </td>
                <td data-label="Status" className={td}>
                  <KeyStatus status={k.status} />
                </td>
                <td data-label="Utworzony" className={`${td} whitespace-nowrap`}>
                  {fmtDay(k.createdAt)}
                </td>
                <td data-label="Wygasa" className={`${td} whitespace-nowrap`}>
                  {k.revokedAt ? '—' : fmtDay(k.expiresAt)}
                  {expiringSoon(k) ? (
                    <span className="ml-1.5">
                      <Lozenge tone="amber">Wkrótce</Lozenge>
                    </span>
                  ) : null}
                  {k.rotatedFromId ? <span className="block text-xs text-sub">po rotacji</span> : null}
                </td>
                <td data-label="Ostatnie użycie" className={`${td} whitespace-nowrap`}>
                  {k.lastUsedAt ? ago(k.lastUsedAt) : 'nigdy'}
                </td>
                <td data-label="Adresy IP" className={`${td} font-mono text-xs`}>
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
                    <Button variant="subtle" disabled={revoke.isPending} onClick={() => setRevoking(k)}>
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
      <RevokeKeyDialog
        k={revoking}
        onClose={() => {
          setRevoking(null);
          revoke.reset();
        }}
        onConfirm={(k) => revoke.mutate(k.id)}
        busy={revoke.isPending}
        error={revoke.error?.message}
      />
    </>
  );
}
