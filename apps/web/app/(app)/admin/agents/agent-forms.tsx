'use client';

import {
  AGENT_ACTION_LABELS,
  AGENT_ACTIONS,
  AGENT_ALLOWED_ACTIONS,
  AGENT_MODE_LABELS,
  AGENT_PERMISSION_PRESETS,
  AGENT_RESOURCE_LABELS,
  AGENT_RESOURCES,
  type AgentAction,
  type AgentDto,
  type AgentMode,
  type AgentPermissions,
  type AgentResource,
  type AgentScopeMode,
  type ApiKeyStatus,
  KEY_EXPIRY_DAYS,
} from '@ap/shared';
import { useEffect, useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import { Callout, CopyButton, cx, Lozenge, RadioCards } from '@/components/ui';
import { principalOptions } from '@/components/work';
import { usePrincipals, useProjects } from '@/lib/queries';
import { StarterKit } from './agent-onboarding';

export type ScopeState = {
  mode: AgentScopeMode;
  projectKeys: string[];
  leadId: string | null;
  standalone: boolean;
};
export type Expiry = 30 | 90 | 365 | null;

const fmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium' });
export const fmtDay = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : 'bezterminowo');
/** Data wygaśnięcia klucza wydanego teraz. */
export const expiryLabel = (e: Expiry) =>
  e === null ? 'bezterminowo' : `do ${fmt.format(new Date(Date.now() + e * 86_400_000))}`;

const samePerms = (a: AgentPermissions, b: AgentPermissions) =>
  AGENT_RESOURCES.every((r) => (a[r] ?? []).join() === (b[r] ?? []).join());

/** Gotowe zestawy uprawnień nad macierzą (Tylko odczyt / Asystent / Pełny dostęp). */
export function PermissionPresets({
  value,
  onChange,
}: {
  value: AgentPermissions;
  onChange: (p: AgentPermissions) => void;
}) {
  return (
    <fieldset
      className="mb-2 flex flex-wrap items-center gap-1.5 border-0 p-0"
      aria-label="Gotowe zestawy uprawnień"
    >
      <span className="text-xs text-sub">Zestaw:</span>
      {AGENT_PERMISSION_PRESETS.map((p) => {
        const on = samePerms(value, p.permissions);
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={on}
            title={p.hint}
            onClick={() => onChange(p.permissions)}
            className={cx(
              'cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition',
              on ? 'border-blue bg-bluebg text-blue' : 'border-line text-sub hover:border-sub hover:text-ink',
            )}
          >
            {p.label}
          </button>
        );
      })}
      {AGENT_PERMISSION_PRESETS.some((p) => samePerms(value, p.permissions)) ? null : (
        <span className="text-xs text-sub italic">własne</span>
      )}
    </fieldset>
  );
}

/** Macierz typ obiektu × akcja. Zapis zaznacza odczyt, odznaczenie odczytu czyści wiersz. */
export function PermissionMatrix({
  value,
  onChange,
  disabled,
}: {
  value: AgentPermissions;
  onChange: (p: AgentPermissions) => void;
  disabled?: boolean;
}) {
  const toggle = (r: AgentResource, a: AgentAction, on: boolean) => {
    const set = new Set(value[r]);
    if (on) {
      set.add(a);
      set.add('read');
    } else if (a === 'read') set.clear();
    else set.delete(a);
    onChange({ ...value, [r]: AGENT_ACTIONS.filter((x) => set.has(x)) });
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Uprawnienia agenta</caption>
        <thead>
          <tr>
            <th className="border-b border-line px-2 py-1.5 text-left text-xs font-semibold text-sub">
              Obiekt
            </th>
            {AGENT_ACTIONS.map((a) => (
              <th
                key={a}
                className="border-b border-line px-2 py-1.5 text-center text-xs font-semibold text-sub"
              >
                {AGENT_ACTION_LABELS[a]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {AGENT_RESOURCES.map((r) => (
            <tr key={r}>
              <th scope="row" className="border-b border-line px-2 py-1.5 text-left font-medium">
                {AGENT_RESOURCE_LABELS[r]}
              </th>
              {AGENT_ACTIONS.map((a) => (
                <td key={a} className="border-b border-line px-2 py-1.5 text-center">
                  {AGENT_ALLOWED_ACTIONS[r].includes(a) ? (
                    <input
                      type="checkbox"
                      className="size-4 cursor-pointer accent-[var(--blue)]"
                      aria-label={`${AGENT_RESOURCE_LABELS[r]}: ${AGENT_ACTION_LABELS[a]}`}
                      checked={value[r].includes(a)}
                      disabled={disabled}
                      onChange={(e) => toggle(r, a, e.target.checked)}
                    />
                  ) : (
                    <span className="text-sub" title="Niedostępne dla tego typu">
                      —
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const MODES: { mode: AgentScopeMode; label: string; hint: string }[] = [
  { mode: 'projects', label: 'Wybrane projekty', hint: 'Plus projekty, które agent sam założy.' },
  {
    mode: 'lead',
    label: 'Projekty lidera',
    hint: 'Projekty prowadzone przez wybraną osobę, także przyszłe.',
  },
  { mode: 'all', label: 'Wszystkie projekty', hint: 'Pełny dostęp w ramach uprawnień.' },
];

export function ScopeEditor({
  value,
  onChange,
  error,
}: {
  value: ScopeState;
  onChange: (s: ScopeState) => void;
  error?: string;
}) {
  const projects = useProjects();
  const people = usePrincipals();
  const set = (p: Partial<ScopeState>) => onChange({ ...value, ...p });
  return (
    <fieldset className="mb-4">
      <legend className="sr-only">Zakres obiektów</legend>
      <RadioCards
        legend="Tryb zakresu"
        hideLegend
        columns={3}
        value={value.mode}
        onChange={(mode) => set({ mode })}
        options={MODES.map((m) => ({ value: m.mode, label: m.label, description: m.hint }))}
      />
      {value.mode === 'projects' ? (
        <div className="-mt-2 max-h-44 overflow-auto rounded-lg border border-line p-2">
          {projects.data?.length ? (
            projects.data.map((p) => (
              <label
                key={p.key}
                className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 hover:bg-soft"
              >
                <input
                  type="checkbox"
                  className="accent-[var(--blue)]"
                  checked={value.projectKeys.includes(p.key)}
                  onChange={(e) =>
                    set({
                      projectKeys: e.target.checked
                        ? [...value.projectKeys, p.key]
                        : value.projectKeys.filter((k) => k !== p.key),
                    })
                  }
                />
                <span className="font-mono text-xs text-sub">{p.key}</span> {p.name}
              </label>
            ))
          ) : (
            <p className="text-sub">Brak projektów. Agent będzie widział projekty, które sam założy.</p>
          )}
        </div>
      ) : null}
      {value.mode === 'lead' ? (
        <div className="-mt-2">
          <Picker
            aria-label="Lider projektów"
            aria-invalid={!!error}
            placeholder="Wybierz osobę…"
            searchPlaceholder="Szukaj osoby…"
            value={value.leadId ?? ''}
            onChange={(v) => set({ leadId: v || null })}
            options={principalOptions(people.data, { kind: 'user' })}
          />
          {error ? <p className="mt-1 text-xs text-red">{error}</p> : null}
        </div>
      ) : null}
      {value.mode !== 'all' ? (
        <label className="mt-2 flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="accent-[var(--blue)]"
            checked={value.standalone}
            onChange={(e) => set({ standalone: e.target.checked })}
          />
          Zadania i notatki bez projektu
        </label>
      ) : null}
    </fieldset>
  );
}

export function ExpirySelect({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: Expiry;
  onChange: (v: Expiry) => void;
}) {
  return (
    <Picker
      id={id}
      value={value === null ? 'never' : String(value)}
      onChange={(v) => onChange(v === 'never' ? null : (Number(v) as Expiry))}
      options={[
        ...KEY_EXPIRY_DAYS.map((d) => ({
          value: String(d),
          label: `${d} dni`,
          hint: expiryLabel(d as Expiry),
        })),
        { value: 'never', label: 'Bezterminowo', hint: 'niezalecane' },
      ]}
    />
  );
}

/** Klucz (albo sekret webhooka) pokazany jeden raz, z kopiowaniem i przykładami użycia. */
export function SecretReveal({
  secret,
  kind = 'key',
  agent,
}: {
  secret: string;
  kind?: 'key' | 'webhook';
  /** Z agentem: pełny pakiet startowy (zip ze skillem, prompt) zamiast samych przykładów. */
  agent?: AgentDto;
}) {
  const [origin, setOrigin] = useState('');
  const [tab, setTab] = useState<'mcp' | 'curl'>('mcp');
  useEffect(() => setOrigin(window.location.origin), []);
  const base = origin || 'https://twoja-domena';
  const snippets = {
    mcp: JSON.stringify(
      {
        mcpServers: {
          'agents-project': {
            type: 'http',
            url: `${base}/api/v1/mcp`,
            // biome-ignore lint/suspicious/noTemplateCurlyInString: zmienna podstawiana przez klienta MCP, nie przez JS
            headers: { Authorization: 'Bearer ${AGENTS_PROJECT_KEY}' },
          },
        },
      },
      null,
      2,
    ),
    curl: `curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" \\\n  ${base}/api/v1/me`,
  };
  return (
    <div>
      <Callout tone="amber" title={kind === 'key' ? 'Klucz widać tylko teraz' : 'Sekret widać tylko teraz'}>
        {kind === 'key'
          ? 'W bazie zostaje tylko jego skrót. Zapisz go w sekretach agenta (np. jako AGENTS_PROJECT_KEY), nigdy w repozytorium.'
          : 'Zapisz go w konfiguracji odbiorcy webhooka. Służy do sprawdzania podpisu każdego żądania.'}
      </Callout>
      <div className="mb-5 flex items-stretch gap-2 rounded-lg border border-line bg-soft p-1.5 pl-3">
        <span className="self-center text-sub">{kind === 'key' ? Icons.key : Icons.lock}</span>
        <code className="min-w-0 flex-1 self-center font-mono text-[13px] break-all select-all">
          {secret}
        </code>
        <CopyButton text={secret} variant="primary" />
      </div>
      {kind === 'key' && agent ? (
        <StarterKit agent={agent} secret={secret} />
      ) : kind === 'key' ? (
        <>
          <div className="mb-2 flex items-center gap-1" role="tablist" aria-label="Przykład użycia">
            {(
              [
                ['mcp', 'Klient MCP'],
                ['curl', 'REST (curl)'],
              ] as const
            ).map(([t, l]) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cx(
                  'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium',
                  tab === t ? 'bg-bluebg text-blue' : 'text-sub hover:bg-hover',
                )}
              >
                {l}
              </button>
            ))}
            <span className="flex-1" />
            <CopyButton text={snippets[tab]} variant="subtle" label="Kopiuj przykład" />
          </div>
          <pre
            role="tabpanel"
            className="max-h-56 overflow-auto rounded-lg bg-[#172b4d] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#e6edf6]"
          >
            {snippets[tab]}
          </pre>
          <p className="mt-2 text-[13px] text-sub">
            {tab === 'mcp'
              ? 'Wklej do konfiguracji klienta MCP agenta (format mcpServers). Klucz podaj w zmiennej środowiskowej.'
              : 'Odpowiedź z danymi agenta i jego uprawnieniami oznacza, że klucz działa.'}{' '}
            <a className="text-blue hover:underline" href="/api/v1/docs" target="_blank" rel="noreferrer">
              Dokumentacja API
            </a>
          </p>
        </>
      ) : (
        <>
          <p className="mb-1.5 text-xs font-semibold text-sub">Weryfikacja podpisu u odbiorcy</p>
          <pre className="overflow-x-auto rounded-lg bg-[#172b4d] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#e6edf6]">
            {`X-AP-Signature: t=<unix>,v1=<hex>\n\nv1 == HMAC-SHA256(sekret, t + "." + surowe_body)\nodrzuć, gdy |teraz − t| > 5 min`}
          </pre>
          <p className="mt-2 text-[13px] text-sub">
            Odpowiedz kodem 2xx w ciągu 10 s. Nieudane dostarczenia są ponawiane 8 razy przez ok. 24 h.
          </p>
        </>
      )}
    </div>
  );
}

export function KeyStatus({ status }: { status: ApiKeyStatus }) {
  if (status === 'active') return <Lozenge tone="green">Aktywny</Lozenge>;
  if (status === 'expired') return <Lozenge tone="amber">Wygasł</Lozenge>;
  return <Lozenge tone="red">Odwołany</Lozenge>;
}

export function AgentStatus({ status }: { status: 'active' | 'suspended' }) {
  return status === 'active' ? <Lozenge tone="green">Aktywny</Lozenge> : <Lozenge>Wstrzymany</Lozenge>;
}

export const sectionTitle = cx('mt-8 mb-2 text-base font-semibold');

/** Tryb zapisu agenta: pełny albo draft (zmiany jako propozycje do akceptacji). */
export function WriteModeEditor({ value, onChange }: { value: AgentMode; onChange: (m: AgentMode) => void }) {
  return (
    <RadioCards
      legend="Tryb zapisu"
      hideLegend
      columns={2}
      value={value}
      onChange={onChange}
      options={[
        {
          value: 'full',
          label: AGENT_MODE_LABELS.full,
          description: 'Zmiany wchodzą od razu. Każdą można cofnąć w Aktywności.',
        },
        {
          value: 'draft',
          label: AGENT_MODE_LABELS.draft,
          badge: <Lozenge tone="agent">Na start</Lozenge>,
          description:
            'Agent zgłasza zmiany jako propozycje; akceptuje je właściciel, lider projektu albo admin.',
        },
      ]}
    />
  );
}
