'use client';

import {
  AGENT_ACTION_LABELS,
  AGENT_ACTIONS,
  AGENT_ALLOWED_ACTIONS,
  AGENT_MODE_LABELS,
  AGENT_RESOURCE_LABELS,
  AGENT_RESOURCES,
  type AgentAction,
  type AgentMode,
  type AgentPermissions,
  type AgentResource,
  type AgentScopeMode,
  type ApiKeyStatus,
  KEY_EXPIRY_DAYS,
} from '@ap/shared';
import { useEffect, useState } from 'react';
import { Button, cx, Lozenge, Select } from '@/components/ui';
import { usePrincipals, useProjects } from '@/lib/queries';

export type ScopeState = {
  mode: AgentScopeMode;
  projectKeys: string[];
  leadId: string | null;
  standalone: boolean;
};
export type Expiry = 30 | 90 | 365 | null;

const fmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium' });
export const fmtDay = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : 'bezterminowo');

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
      <legend className="mb-1.5 text-xs font-semibold text-sub">Zakres obiektów</legend>
      <div className="grid gap-1.5">
        {MODES.map((m) => (
          <label key={m.mode} className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name="scope-mode"
              className="mt-1 accent-[var(--blue)]"
              checked={value.mode === m.mode}
              onChange={() => set({ mode: m.mode })}
            />
            <span>
              <span className="font-medium">{m.label}</span>
              <span className="block text-xs text-sub">{m.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {value.mode === 'projects' ? (
        <div className="mt-2 max-h-40 overflow-auto rounded-[3px] border border-line p-2">
          {projects.data?.length ? (
            projects.data.map((p) => (
              <label key={p.key} className="flex cursor-pointer items-center gap-2 py-0.5">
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
        <div className="mt-2">
          <Select
            aria-label="Lider projektów"
            aria-invalid={!!error}
            value={value.leadId ?? ''}
            onChange={(e) => set({ leadId: e.target.value || null })}
          >
            <option value="">Wybierz osobę…</option>
            {people.data
              ?.filter((p) => p.kind === 'user')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </Select>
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
    <Select
      id={id}
      value={value === null ? 'never' : String(value)}
      onChange={(e) => onChange(e.target.value === 'never' ? null : (Number(e.target.value) as Expiry))}
    >
      {KEY_EXPIRY_DAYS.map((d) => (
        <option key={d} value={d}>
          {d} dni
        </option>
      ))}
      <option value="never">Bezterminowo</option>
    </Select>
  );
}

/** Klucz (albo sekret webhooka) pokazany jeden raz, z kopiowaniem i przykładem użycia. */
export function SecretReveal({ secret, kind = 'key' }: { secret: string; kind?: 'key' | 'webhook' }) {
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const copy = async () => {
    await navigator.clipboard.writeText(secret);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div>
      <div className="mb-3 rounded bg-amberbg px-3 py-2 text-sm">
        {kind === 'key'
          ? 'Skopiuj klucz teraz. Po zamknięciu okna nie da się go odczytać, w bazie zostaje tylko jego skrót.'
          : 'Skopiuj sekret teraz i zapisz go w konfiguracji agenta. Po zamknięciu okna nie da się go odczytać.'}
      </div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-[3px] bg-soft px-2 py-2 font-mono text-[13px] break-all select-all">
          {secret}
        </code>
        <Button variant="primary" onClick={copy}>
          {copied ? 'Skopiowano' : 'Kopiuj'}
        </Button>
      </div>
      {kind === 'webhook' ? (
        <>
          <p className="mt-3 mb-1 text-xs font-semibold text-sub">Weryfikacja podpisu u odbiorcy</p>
          <pre className="overflow-x-auto rounded-[3px] bg-soft px-2 py-2 font-mono text-xs">
            {`X-AP-Signature: t=<unix>,v1=<hex>\nv1 == HMAC-SHA256(sekret, t + "." + surowe_body)\nodrzuć, gdy |teraz − t| > 5 min`}
          </pre>
        </>
      ) : null}
      {kind === 'key' ? (
        <>
          <p className="mt-3 mb-1 text-xs font-semibold text-sub">Sprawdzenie klucza</p>
          <pre className="overflow-x-auto rounded-[3px] bg-soft px-2 py-2 font-mono text-xs">
            {`curl -H "Authorization: Bearer ${secret.slice(0, 12)}…" \\\n  ${origin}/api/v1/me`}
          </pre>
          <p className="mt-2 text-[13px] text-sub">
            Pełny opis endpointów:{' '}
            <a className="text-blue hover:underline" href="/api/v1/docs" target="_blank" rel="noreferrer">
              dokumentacja API
            </a>
            .
          </p>
        </>
      ) : null}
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
    <fieldset className="mb-4">
      <legend className="mb-1.5 text-xs font-semibold text-sub">Tryb zapisu</legend>
      {(
        [
          ['full', 'Zmiany wprowadzane od razu, z możliwością cofnięcia w Aktywności.'],
          ['draft', 'Każdą zmianę agent zgłasza jako propozycję; człowiek ją akceptuje albo odrzuca.'],
        ] as const
      ).map(([m, hint]) => (
        <label key={m} className="mb-1 flex cursor-pointer items-start gap-2">
          <input
            type="radio"
            name="write-mode"
            className="mt-1 accent-[var(--blue)]"
            checked={value === m}
            onChange={() => onChange(m)}
          />
          <span>
            <span className="font-medium">{AGENT_MODE_LABELS[m]}</span>
            <span className="block text-[13px] text-sub">{hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
