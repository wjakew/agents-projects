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
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { useCreateIntent } from '@/components/create-menu';
import { Icons } from '@/components/icons';
import {
  Alert,
  AsideTitle,
  Avatar,
  Button,
  cx,
  DialogSection,
  Field,
  FilterInput,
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
import { agentIssues, nf, Tile } from './[id]/agent-data';
import {
  type Expiry,
  ExpirySelect,
  expiryLabel,
  PermissionMatrix,
  PermissionPresets,
  ScopeEditor,
  type ScopeState,
  WriteModeEditor,
} from './agent-forms';
import { handOffSecret } from './connect-wizard';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';

const EMPTY_SCOPE: ScopeState = { mode: 'projects', projectKeys: [], leadId: null, standalone: true };

function CreateAgentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const router = useRouter();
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
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['agents'] });
      // Klucz trafia do kreatora w pamięci, nie w adresie strony.
      handOffSecret(r.agent.id, r.secret);
      close();
      router.push(`/admin/agents/${r.agent.id}?connect=1`);
    },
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
          <PermissionPresets value={permissions} onChange={setPermissions} />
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

type Filter = 'all' | 'attention' | 'active' | 'suspended' | 'draft';

/** Wykres wywołań z 7 dni w komórce tabeli (ostatni słupek = dziś). */
function Sparkline({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  const total = data.reduce((s, n) => s + n, 0);
  return (
    <span className="inline-flex items-center gap-2" title={`Wywołania z 7 dni: ${nf.format(total)}`}>
      <span className="flex h-6 items-end gap-[2px]" aria-hidden>
        {data.map((n, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: stała liczba dni, kolejność się nie zmienia
            key={i}
            className={cx('w-[5px] rounded-[1px]', n ? 'bg-viz-1' : 'bg-line')}
            style={{ height: `${Math.max(2, (n / max) * 24)}px` }}
          />
        ))}
      </span>
      <span className="text-[13px] tabular-nums">{nf.format(total)}</span>
    </span>
  );
}

function State({ a }: { a: AgentDto }) {
  const issues = agentIssues(a);
  if (a.status === 'suspended') return <Lozenge tone="red">Wstrzymany</Lozenge>;
  if (!a.lastSeenAt) return <Lozenge tone="blue">Czeka na połączenie</Lozenge>;
  if (issues.length)
    return (
      <span title={issues.map((i) => i.text).join('\n')}>
        <Lozenge tone="amber">Wymaga uwagi</Lozenge>
      </span>
    );
  return <Lozenge tone="green">Działa</Lozenge>;
}

export function AgentsAdmin() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  useCreateIntent('agent', () => setOpen(true));
  const agents = useQuery({
    queryKey: ['agents'],
    queryFn: () => api<AgentDto[]>('/agents'),
    refetchInterval: 60_000,
  });
  const all = agents.data ?? [];
  const attention = all.flatMap((a) => agentIssues(a).map((i) => ({ ...i, agent: a })));
  const needsAttention = new Set(attention.map((i) => i.agent.id));
  const matches = (a: AgentDto, f: Filter) =>
    f === 'all' ||
    (f === 'attention' && needsAttention.has(a.id)) ||
    (f === 'active' && a.status === 'active') ||
    (f === 'suspended' && a.status === 'suspended') ||
    (f === 'draft' && a.mode === 'draft');
  const needle = q.trim().toLowerCase();
  const rows = all.filter(
    (a) =>
      matches(a, filter) &&
      (!needle ||
        a.name.toLowerCase().includes(needle) ||
        a.description.toLowerCase().includes(needle) ||
        a.owner?.name.toLowerCase().includes(needle)),
  );
  const sum = (f: (a: AgentDto) => number) => all.reduce((s, a) => s + f(a), 0);
  const calls = sum((a) => a.calls24h);
  const errors = sum((a) => a.errors24h);
  const connected = all.filter((a) => a.status === 'active' && a.lastSeenAt).length;
  const activeCount = all.filter((a) => a.status === 'active').length;
  const FILTERS: [Filter, string][] = [
    ['all', 'Wszyscy'],
    ['attention', 'Wymaga uwagi'],
    ['active', 'Aktywni'],
    ['suspended', 'Wstrzymani'],
    ['draft', 'Tryb draft'],
  ];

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
              className="px-2 py-1.5 text-blue hover:underline max-md:hidden"
            >
              Dokumentacja API
            </a>
            <Button variant="primary" onClick={() => setOpen(true)}>
              + Nowy agent
            </Button>
          </>
        }
      />
      {agents.error ? <Alert>{agents.error.message}</Alert> : null}
      {all.length ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile
              label="Agenci aktywni"
              value={`${activeCount} / ${all.length}`}
              sub={`połączeni: ${connected}`}
            />
            <Tile label="Wywołania · 24 h" value={nf.format(calls)} />
            <Tile
              label="Błędy · 24 h"
              value={nf.format(errors)}
              sub={
                calls
                  ? `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 }).format((errors / calls) * 100)}% wywołań`
                  : undefined
              }
            />
            <Tile label="Zmiany danych · 24 h" value={nf.format(sum((a) => a.changes24h))} />
          </div>
          {attention.length ? (
            <section
              aria-labelledby="attention-h"
              className="mb-5 rounded-lg border border-amber/40 bg-amberbg/40"
            >
              <h2 id="attention-h" className="px-4 pt-3 pb-1 text-sm font-semibold">
                Wymaga uwagi <span className="font-normal text-sub">· {attention.length}</span>
              </h2>
              <ul>
                {attention.slice(0, 6).map((i) => (
                  <li
                    key={`${i.agent.id}-${i.id}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-amber/20 px-4 py-2 text-[13px] first:border-t-0"
                  >
                    <span className="shrink-0 text-amber [&_svg]:size-4">{i.icon}</span>
                    <Link href={`/admin/agents/${i.agent.id}`} className="font-semibold hover:underline">
                      {i.agent.name}
                    </Link>
                    <span className="min-w-0 flex-1">{i.text}</span>
                    <Link href={i.href} className="font-medium text-blue hover:underline">
                      {i.action}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <FilterInput
              placeholder="Szukaj agenta, opisu, właściciela"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Szukaj agentów"
              className="w-64 max-md:w-full"
            />
            <fieldset
              className="flex max-w-full overflow-x-auto rounded-[3px] border-0 bg-soft p-0.5 [scrollbar-width:none]"
              aria-label="Filtr agentów"
            >
              {FILTERS.map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={filter === v}
                  onClick={() => setFilter(v)}
                  className={cx(
                    'h-7 shrink-0 cursor-pointer rounded-[3px] px-2.5 text-xs font-medium whitespace-nowrap max-md:h-9',
                    filter === v ? 'bg-bg text-ink shadow-sm' : 'text-sub hover:text-ink',
                  )}
                >
                  {l} <span className="text-sub tabular-nums">{all.filter((a) => matches(a, v)).length}</span>
                </button>
              ))}
            </fieldset>
          </div>
        </>
      ) : (
        <p className="mb-4 max-w-2xl text-sub">
          Agent to tożsamość z własnymi uprawnieniami i zakresem projektów. Klucze API dziedziczą uprawnienia
          agenta; każdą zmianę zrobioną kluczem widać w Aktywności z plakietką agenta.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="ap-stack w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Agent</th>
              <th className={th}>Stan</th>
              <th className={th}>Dostęp</th>
              <th className={th}>Wywołania · 7 dni</th>
              <th className={`${th} text-right`}>Zmiany 24 h</th>
              <th className={th}>Klucze</th>
              <th className={th}>Ostatnio aktywny</th>
            </tr>
          </thead>
          <tbody>
            {agents.isPending ? (
              <tr>
                <td className={`${td} py-8 text-center text-sub`} colSpan={7}>
                  <Spinner /> Ładowanie…
                </td>
              </tr>
            ) : null}
            {agents.data?.length === 0 ? (
              <tr>
                <td className={`${td} py-10 text-center`} colSpan={7}>
                  <p className="font-semibold">Nie ma jeszcze agentów</p>
                  <p className="mx-auto mt-1 mb-3 max-w-md text-[13px] text-sub">
                    Utwórz pierwszego, np. Hermesa. Kreator poprowadzi przez klucz API, pakiet startowy i test
                    połączenia.
                  </p>
                  <Button variant="primary" onClick={() => setOpen(true)}>
                    + Nowy agent
                  </Button>
                </td>
              </tr>
            ) : null}
            {all.length > 0 && rows.length === 0 ? (
              <tr>
                <td className={`${td} py-8 text-center text-sub`} colSpan={7}>
                  Brak agentów dla tych filtrów.
                </td>
              </tr>
            ) : null}
            {rows.map((a) => {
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
                  <td data-label="Stan" className={td}>
                    <State a={a} />
                  </td>
                  <td data-label="Dostęp" className={`${td} text-[13px]`}>
                    {permissionsSummary(a.permissions)}
                    <span className="block text-xs text-sub">
                      {scopeSummary(a.scope)}
                      {a.mode === 'draft' ? ' · tryb draft' : ''}
                    </span>
                  </td>
                  <td data-label="Wywołania · 7 dni" className={td}>
                    <Sparkline data={a.calls7d} />
                    {a.errors24h ? (
                      <span className="block text-xs text-red">
                        {a.errors24h} {a.errors24h === 1 ? 'błąd' : 'błędów'} w 24 h
                      </span>
                    ) : null}
                  </td>
                  <td data-label="Zmiany 24 h" className={`${td} text-right tabular-nums`}>
                    {a.changes24h}
                  </td>
                  <td data-label="Klucze" className={`${td} whitespace-nowrap`}>
                    {active} {active === 1 ? 'aktywny' : 'aktywne'}
                  </td>
                  <td data-label="Ostatnio aktywny" className={`${td} whitespace-nowrap`}>
                    {a.lastSeenAt ? ago(a.lastSeenAt) : 'nigdy'}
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
