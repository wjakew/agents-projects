'use client';

import type { AgentMode, AgentScopeDto } from '@ap/shared';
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
import { useCreateIntent } from '@/components/create-menu';
import { Icons } from '@/components/icons';
import {
  Alert,
  AsideTitle,
  Avatar,
  Button,
  DialogSection,
  Field,
  Input,
  Lozenge,
  Modal,
  PageHeader,
  Spinner,
  SummaryList,
} from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { usePrincipals, useProjects } from '@/lib/queries';
import {
  AgentStatus,
  type Expiry,
  ExpirySelect,
  expiryLabel,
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

  const projects = useProjects();
  const people = usePrincipals();
  const scopeText = scopeSummary({
    mode: scope.mode,
    standalone: scope.mode === 'all' ? true : scope.standalone,
    lead: people.data?.find((p) => p.id === scope.leadId) ?? null,
    projects: (projects.data ?? []).filter((p) => scope.projectKeys.includes(p.key)),
  } as AgentScopeDto);
  const writes = Object.values(permissions).some((a) => a.some((x) => x !== 'read'));

  if (m.data)
    return (
      <Modal
        open={open}
        onOpenChange={(o) => !o && close()}
        size="lg"
        tone="green"
        icon={Icons.checkCircle}
        title={`Agent ${m.data.agent.name} jest gotowy`}
        description="Klucz API został wygenerowany. Skopiuj go przed zamknięciem okna."
        aside={
          <>
            <AsideTitle>Dalej</AsideTitle>
            <ol className="grid gap-3 text-[13px]">
              {[
                ['Zapisz klucz', 'W sekretach agenta, np. jako AGENTS_PROJECT_KEY.'],
                ['Podłącz MCP albo REST', 'Przykład konfiguracji obok. Instrukcja: docs/hermes.md.'],
                ['Dodaj webhook', 'Opcjonalnie, w szczegółach agenta: zmiany od ludzi w kilka sekund.'],
              ].map(([t, d], n) => (
                <li key={t} className="flex gap-2.5">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-bluebg text-[11px] font-bold text-blue">
                    {n + 1}
                  </span>
                  <span>
                    <span className="block font-medium">{t}</span>
                    <span className="text-xs text-sub">{d}</span>
                  </span>
                </li>
              ))}
            </ol>
          </>
        }
        footerNote="Klucz możesz w każdej chwili odwołać albo zrotować"
        footer={
          <>
            <Link
              href={`/admin/agents/${m.data.agent.id}`}
              className="inline-flex h-8 items-center rounded-[3px] px-3 font-medium text-blue hover:bg-hover"
            >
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
      size="xl"
      tone="agent"
      icon={Icons.bot}
      title="Nowy agent"
      description="Agent to osobna tożsamość z własnymi uprawnieniami i zakresem. Jego zmiany widać w Aktywności z plakietką agenta."
      aside={
        <>
          <AsideTitle>Podsumowanie</AsideTitle>
          <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-line bg-bg p-3">
            <Avatar name={name || 'Agent'} color="var(--agent)" size={32} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{name || 'Nazwa agenta'}</p>
              <p className="truncate text-xs text-sub">{description || 'Bez opisu'}</p>
            </div>
          </div>
          <SummaryList
            items={[
              ['Uprawnienia', permissionsSummary(permissions)],
              ['Zakres', scopeText],
              ['Tryb', mode === 'draft' ? 'Draft: propozycje do akceptacji' : 'Pełny: zmiany od razu'],
              ['Klucz', expiryLabel(expiry)],
              ['Limity', '120 żądań i 30 zapisów na minutę'],
            ]}
          />
          {writes && mode === 'full' ? (
            <p className="mt-4 rounded-md bg-amberbg px-2.5 py-2 text-xs leading-relaxed">
              Agent zmieni dane bez akceptacji. Na początek rozważ tryb draft.
            </p>
          ) : null}
        </>
      }
      footerNote="Uprawnienia i zakres zmienisz później w szczegółach agenta"
      footer={
        <>
          <Button variant="subtle" onClick={close}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="agent-form" busy={m.isPending}>
            {Icons.key} Utwórz i wygeneruj klucz
          </Button>
        </>
      }
    >
      <form id="agent-form" onSubmit={submit} noValidate>
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <DialogSection step={1} title="Tożsamość" description="Nazwa pojawia się przy każdej zmianie agenta.">
          <div className="grid gap-x-4 sm:grid-cols-2">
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
          </div>
        </DialogSection>
        <DialogSection
          step={2}
          title="Uprawnienia"
          description="Co agent może robić z każdym typem obiektu. Zapis zaznacza też odczyt."
        >
          <div className="rounded-lg border border-line px-2 py-1">
            <PermissionMatrix value={permissions} onChange={setPermissions} />
          </div>
        </DialogSection>
        <DialogSection
          step={3}
          title="Zakres"
          description="Których projektów dotyczą uprawnienia. Obiekty poza zakresem są dla agenta niewidoczne (404)."
        >
          <ScopeEditor value={scope} onChange={setScope} error={err?.fieldErrors['scope.leadId']} />
        </DialogSection>
        <DialogSection step={4} title="Tryb zapisu">
          <WriteModeEditor value={mode} onChange={setMode} />
        </DialogSection>
        <DialogSection
          step={5}
          title="Klucz API"
          description="Pierwszy klucz powstanie razem z agentem. Na 7 dni przed wygaśnięciem przyjdzie przypomnienie e-mail."
        >
          <Field label="Ważność klucza">
            {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
          </Field>
        </DialogSection>
      </form>
    </Modal>
  );
}

export function AgentsAdmin() {
  const [open, setOpen] = useState(false);
  useCreateIntent('agent', () => setOpen(true));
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
