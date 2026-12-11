'use client';

import {
  type AgentDto,
  type AgentSkillBundle,
  agentCapabilities,
  buildAgentSkill,
  KEY_ENV,
  permissionsSummary,
  SKILL_DIR,
} from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import { strToU8, zipSync } from 'fflate';
import { useEffect, useMemo, useState } from 'react';
import { Icons } from '@/components/icons';
import { Button, Callout, CopyButton, cx, Lozenge } from '@/components/ui';
import { ago } from '@/components/work';
import { api } from '@/lib/api';

/*
 * Pakiet startowy agenta (ADR-020): skill (SKILL.md + references/), prompt startowy, konfiguracja MCP
 * i .env. Zip powstaje w przeglądarce, więc pełny klucz API nie wraca na serwer.
 */

export function useOrigin(): string {
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  return origin || 'https://twoja-domena';
}

const toSkillAgent = (a: AgentDto) => ({
  id: a.id,
  name: a.name,
  description: a.description,
  permissions: a.permissions,
  scope: a.scope,
  mode: a.mode,
});

/** Wersja aplikacji z GET /health: skill jest do niej przypięty (VERSION, frontmatter). */
export function useAppVersion(): string | null {
  const q = useQuery({
    queryKey: ['app-version'],
    queryFn: () => api<{ version: string }>('/health'),
    staleTime: 5 * 60_000,
  });
  return q.data?.version ?? null;
}

export type StarterKitBundle = AgentSkillBundle & { ready: boolean };

export function useStarterKit(agent: AgentDto, secret?: string, secretInPrompt = false): StarterKitBundle {
  const origin = useOrigin();
  const appVersion = useAppVersion();
  return useMemo(
    () => ({
      ...buildAgentSkill({
        agent: toSkillAgent(agent),
        baseUrl: origin,
        secret,
        secretInPrompt,
        appVersion: appVersion ?? '0.0.0',
      }),
      ready: appVersion !== null,
    }),
    [agent, origin, secret, secretInPrompt, appVersion],
  );
}

/** Zapisuje pakiet jako plik .zip (katalog agents-project/). */
export function downloadKit(kit: AgentSkillBundle) {
  const files = Object.fromEntries(Object.entries(kit.files).map(([p, c]) => [p, strToU8(c)]));
  const zip = zipSync(files, { level: 6 });
  const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = kit.fileName;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const pre =
  'max-h-64 overflow-auto rounded-lg bg-[#172b4d] px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[#e6edf6]';

type Tab = 'kit' | 'prompt' | 'mcp' | 'curl';
const TABS: [Tab, string][] = [
  ['kit', 'Pakiet startowy'],
  ['prompt', 'Prompt startowy'],
  ['mcp', 'Klient MCP'],
  ['curl', 'REST (curl)'],
];

function KitContents({ kit }: { kit: AgentSkillBundle }) {
  const describe: Record<string, string> = {
    'SKILL.md': 'jak pracować z systemem, procedura startu, konwencje, błędy',
    VERSION: 'wersja skilla do sprawdzania aktualizacji',
    'references/permissions.md': 'uprawnienia, zakres i tryb zapisu tego agenta',
    'references/rest-api.md': 'dostępne endpointy z przykładami',
    'references/mcp-tools.md': 'dostępne narzędzia MCP',
    'references/collaboration.md': 'wzmianki, przypisania, komentarze, powiadomienia',
    'references/artifacts.md': 'jak pisać artefakty HTML',
    'references/diagrams.md': 'Mermaid i operacje na diagramach',
    'config/mcp.json': 'konfiguracja klienta MCP',
    '.env': 'adres aplikacji i klucz API',
    'START_PROMPT.md': 'prompt startowy do wklejenia',
  };
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 rounded-lg border border-line p-2 text-[13px]">
      {Object.keys(kit.files).map((p) => {
        const short = p.slice(SKILL_DIR.length + 1);
        return (
          <li key={p} className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 font-mono text-xs">{short}</span>
            <span className="truncate text-xs text-sub">{describe[short] ?? ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Wszystko, czego agent potrzebuje na start: zip ze skillem, prompt i konfiguracja.
 * secret: pełny klucz (tylko zaraz po wygenerowaniu); bez niego zip ma miejsce na klucz.
 */
export function StarterKit({ agent, secret }: { agent: AgentDto; secret?: string }) {
  const [tab, setTab] = useState<Tab>('kit');
  const [keyInPrompt, setKeyInPrompt] = useState(false);
  const kit = useStarterKit(agent, secret, keyInPrompt);
  const origin = useOrigin();
  const [downloaded, setDownloaded] = useState(false);
  const mcp = kit.files[`${SKILL_DIR}/config/mcp.json`]!;
  const curl = `curl -H "Authorization: Bearer $${KEY_ENV}" ${origin}/api/v1/health/agent\ncurl -H "Authorization: Bearer $${KEY_ENV}" ${origin}/api/v1/me/permissions`;

  return (
    <div>
      <div
        className="mb-2 flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label="Jak podłączyć agenta"
      >
        {TABS.map(([t, l]) => (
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
      </div>
      <div role="tabpanel">
        {tab === 'kit' ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-soft p-3">
              <span className="grid size-9 place-items-center rounded-lg bg-agentbg text-agent">
                {Icons.package}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{kit.fileName}</span>
                <span className="block text-xs text-sub">
                  Skill „agents-project” z uprawnieniami agenta, prompt startowy, MCP i{' '}
                  {secret ? 'klucz API w .env' : 'miejsce na klucz w .env'}
                </span>
                <span className="mt-0.5 block font-mono text-[11px] text-sub">
                  wersja {kit.ready ? kit.version : '…'}
                </span>
              </span>
              <Button
                variant="primary"
                disabled={!kit.ready}
                onClick={() => {
                  downloadKit(kit);
                  setDownloaded(true);
                }}
              >
                {Icons.download} {downloaded ? 'Pobierz ponownie' : 'Pobierz .zip'}
              </Button>
            </div>
            {secret ? (
              <p className="flex gap-2 rounded-md bg-amberbg px-2.5 py-2 text-xs leading-relaxed">
                <span className="mt-0.5">{Icons.warn}</span>
                Zip zawiera klucz API w pliku agents-project/.env. Przekaż go agentowi bezpiecznym kanałem i
                nie commituj do repozytorium.
              </p>
            ) : null}
            <KitContents kit={kit} />
            <p className="text-[13px] text-sub">
              Rozpakuj do katalogu skilli agenta (np.{' '}
              <code className="font-mono text-xs">.claude/skills/</code> albo dowolnego miejsca, które agent
              czyta), ustaw zmienne z <code className="font-mono text-xs">.env</code> i wklej prompt startowy.
            </p>
          </div>
        ) : null}
        {tab === 'prompt' ? (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {secret ? (
                <label className="flex cursor-pointer items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    className="accent-[var(--blue)]"
                    checked={keyInPrompt}
                    onChange={(e) => setKeyInPrompt(e.target.checked)}
                  />
                  Wstaw klucz do treści promptu (gdy agent nie ma zmiennych środowiskowych)
                </label>
              ) : (
                <span className="text-[13px] text-sub">Klucz agent czyta ze zmiennej {KEY_ENV}.</span>
              )}
              <span className="flex-1" />
              <CopyButton text={kit.startPrompt} variant="primary" label="Kopiuj prompt" />
            </div>
            <pre className={pre}>{kit.startPrompt}</pre>
          </div>
        ) : null}
        {tab === 'mcp' ? (
          <div className="grid gap-2">
            <div className="flex items-center">
              <span className="text-[13px] text-sub">Format mcpServers; klucz w zmiennej {KEY_ENV}.</span>
              <span className="flex-1" />
              <CopyButton text={mcp} variant="subtle" label="Kopiuj" />
            </div>
            <pre className={pre}>{mcp}</pre>
          </div>
        ) : null}
        {tab === 'curl' ? (
          <div className="grid gap-2">
            <div className="flex items-center">
              <span className="text-[13px] text-sub">
                Odpowiedź <code className="font-mono text-xs">status: ok</code> oznacza, że klucz działa.
              </span>
              <span className="flex-1" />
              <CopyButton text={curl} variant="subtle" label="Kopiuj" />
            </div>
            <pre className={pre}>{curl}</pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Step({
  ok,
  optional,
  title,
  children,
}: {
  ok: boolean;
  optional?: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-2.5">
      <span
        className={cx(
          'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px]',
          ok ? 'bg-greenbg text-green' : optional ? 'bg-soft text-sub' : 'bg-amberbg text-amber',
        )}
        aria-hidden
      >
        {ok ? Icons.check : optional ? '–' : '!'}
      </span>
      <span className="min-w-0">
        <span className="block font-medium">
          {title}
          <span className="sr-only">{ok ? ' (gotowe)' : optional ? ' (opcjonalne)' : ' (do zrobienia)'}</span>
        </span>
        <span className="block text-xs text-sub">{children}</span>
      </span>
    </li>
  );
}

/** Sekcja w szczegółach agenta: stan podłączenia, pakiet startowy (bez klucza) i możliwości. */
export function AgentConnectPanel({ agent, onNewKey }: { agent: AgentDto; onNewKey: () => void }) {
  const kit = useStarterKit(agent);
  const active = agent.keys.filter((k) => k.status === 'active');
  const used = active.some((k) => k.lastUsedAt);
  const caps = agentCapabilities(agent.permissions);
  const [showCaps, setShowCaps] = useState(false);
  const allowed = caps.filter((c) => c.allowed);

  return (
    <section
      aria-labelledby="connect-title"
      className="mt-8 grid gap-4 rounded-xl border border-line p-4 lg:grid-cols-[1fr_1.2fr]"
    >
      <div>
        <h2 id="connect-title" className="mb-1 text-base font-semibold">
          Połączenie i instrukcje
        </h2>
        <p className="mb-3 text-[13px] text-sub">
          Pakiet startowy uczy agenta pracy z systemem i opisuje jego uprawnienia. Pobierz go ponownie po
          zmianie uprawnień albo każ agentowi odświeżyć instrukcje z{' '}
          <code className="font-mono text-xs">GET /me/skill</code>.
        </p>
        <ol className="grid gap-2.5 text-[13px]">
          <Step ok={active.length > 0} title="Aktywny klucz API">
            {active.length ? (
              `${active.length} ${active.length === 1 ? 'aktywny klucz' : 'aktywne klucze'}`
            ) : (
              <button type="button" className="cursor-pointer text-blue hover:underline" onClick={onNewKey}>
                Wygeneruj klucz
              </button>
            )}
          </Step>
          <Step ok={used} title="Pierwsze połączenie">
            {agent.lastSeenAt ? `Ostatnio aktywny ${ago(agent.lastSeenAt)}` : 'Agent jeszcze nie użył klucza'}
          </Step>
          <Step ok={agent.webhooks > 0} optional title="Webhook">
            {agent.webhooks
              ? `${agent.webhooks} skonfigurowane`
              : 'Opcjonalnie: zmiany od ludzi w kilka sekund'}
          </Step>
          <Step ok={agent.artifacts > 0} optional title="Pierwszy artefakt">
            {agent.artifacts
              ? `${agent.artifacts} w zakładce Artefakty`
              : 'Raporty HTML zostawione przez agenta'}
          </Step>
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" disabled={!kit.ready} onClick={() => downloadKit(kit)}>
            {Icons.download} Pobierz skill (.zip)
          </Button>
          <CopyButton text={kit.startPrompt} label="Kopiuj prompt startowy" />
        </div>
        <p className="mt-2 text-xs text-sub">
          Wersja skilla:{' '}
          <code className="font-mono" title="wersja aplikacji + skrót uprawnień, zakresu i trybu">
            {kit.ready ? kit.version : '…'}
          </code>
          . Agent sprawdza ją sam przez <code className="font-mono">GET /me/skill/version</code> i pobiera
          nowszą przez <code className="font-mono">GET /me/skill/bundle</code>.
        </p>
        <p className="mt-2 text-xs text-sub">
          Ten zip nie zawiera klucza (jest pokazywany tylko raz): agent czyta go ze zmiennej {KEY_ENV}. Pakiet
          z kluczem dostaniesz przy nowym kluczu albo rotacji.
        </p>
      </div>
      <div className="min-w-0">
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-sm font-semibold">Co agent widzi i może</h3>
          <span className="flex-1" />
          {agent.mode === 'draft' ? <Lozenge tone="agent">Draft</Lozenge> : null}
        </div>
        <p className="mb-2 text-[13px]">{permissionsSummary(agent.permissions)}</p>
        <Callout tone="blue" title="Samosprawdzenie agenta">
          <code className="font-mono text-xs">GET /health/agent</code> sprawdza usługę i klucz,{' '}
          <code className="font-mono text-xs">GET /me/permissions?check=tasks:update&amp;object=WEB-12</code>{' '}
          — konkretną akcję. Osoby do @wzmianek:{' '}
          <code className="font-mono text-xs">GET /principals/search?q=…</code>.
        </Callout>
        <button
          type="button"
          className="mb-2 cursor-pointer text-[13px] text-blue hover:underline"
          aria-expanded={showCaps}
          onClick={() => setShowCaps((s) => !s)}
        >
          {showCaps ? 'Ukryj' : 'Pokaż'} dostępne wywołania ({allowed.length} z {caps.length})
        </button>
        {showCaps ? (
          <ul className="grid max-h-72 gap-0.5 overflow-auto rounded-lg border border-line p-2 text-xs">
            {caps.map((c) => (
              <li
                key={c.id}
                className={cx(
                  'flex items-baseline gap-2',
                  !c.allowed && 'text-sub line-through decoration-sub/40',
                )}
              >
                <span
                  className={cx(
                    'shrink-0 rounded px-1 text-[10px] font-bold uppercase',
                    c.kind === 'mcp' ? 'bg-agentbg text-agent' : 'bg-bluebg text-blue',
                  )}
                >
                  {c.kind}
                </span>
                <span className="shrink-0 font-mono">{c.call}</span>
                <span className="truncate text-sub">{c.summary}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
