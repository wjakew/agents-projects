'use client';

import { type AgentDto, type CreatedKeyDto, KEY_ENV } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Icons } from '@/components/icons';
import {
  Alert,
  Button,
  Callout,
  CopyButton,
  cx,
  Field,
  Input,
  Modal,
  RadioCards,
  Spinner,
} from '@/components/ui';
import { ago } from '@/components/work';
import { api } from '@/lib/api';
import { type Expiry, ExpirySelect } from './agent-forms';
import { StarterKit, useOrigin } from './agent-onboarding';

/*
 * Kreator podłączania agenta (ADR-020): klucz → pakiet startowy → test połączenia.
 * Pełny klucz istnieje tylko w pamięci przeglądarki: po utworzeniu agenta lista przekazuje go tutaj
 * przez handOffSecret, nigdy przez adres strony.
 */

const handed = new Map<string, string>();
/** Przekazuje świeży klucz do kreatora na stronie agenta (po utworzeniu agenta). */
export function handOffSecret(agentId: string, secret: string) {
  handed.set(agentId, secret);
}
function takeSecret(agentId: string): string | null {
  const s = handed.get(agentId) ?? null;
  handed.delete(agentId);
  return s;
}

type Step = 1 | 2 | 3;
const STEPS: [Step, string][] = [
  [1, 'Klucz API'],
  [2, 'Pakiet startowy'],
  [3, 'Test połączenia'],
];

function Stepper({ step }: { step: Step }) {
  return (
    <ol aria-label="Kroki" className="mb-5 flex gap-2">
      {STEPS.map(([n, label]) => (
        <li
          key={n}
          aria-current={n === step ? 'step' : undefined}
          className={cx(
            'flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium',
            n < step ? 'text-green' : n === step ? 'text-blue' : 'text-sub',
          )}
        >
          <span
            className={cx(
              'grid size-6 shrink-0 place-items-center rounded-full text-xs [&_svg]:size-3.5',
              n < step ? 'bg-greenbg' : n === step ? 'bg-blue text-on-accent' : 'bg-soft',
            )}
          >
            {n < step ? Icons.check : n}
          </span>
          <span className="truncate">{label}</span>
        </li>
      ))}
    </ol>
  );
}

function Connection({ agent, since }: { agent: AgentDto; since: number }) {
  const origin = useOrigin();
  const q = useQuery({
    queryKey: ['agent', agent.id],
    queryFn: () => api<AgentDto>(`/agents/${agent.id}`),
    initialData: agent,
    refetchInterval: 3000,
  });
  const seen = q.data.lastSeenAt;
  const fresh = !!seen && new Date(seen).getTime() >= since - 60_000;
  const curl = `curl -H "Authorization: Bearer $${KEY_ENV}" ${origin}/api/v1/health/agent`;
  return (
    <div className="grid gap-4">
      {fresh ? (
        <Callout tone="green" title="Agent połączył się">
          Ostatnie wywołanie {ago(seen!)}. Jego działania zobaczysz w zakładce Aktywność, a ruch w Użyciu API.
        </Callout>
      ) : (
        <div
          role="status"
          className="flex items-center gap-3 rounded-lg border border-line bg-side px-4 py-3"
        >
          <Spinner />
          <span className="min-w-0">
            <span className="block font-medium">Czekamy na pierwsze wywołanie agenta…</span>
            <span className="block text-xs text-sub">
              {seen
                ? `Wcześniej był aktywny ${ago(seen)}. Uruchom go z nowym pakietem.`
                : 'Uruchom agenta z pakietem startowym. Strona odświeża się sama.'}
            </span>
          </span>
        </div>
      )}
      <div>
        <div className="mb-1.5 flex items-center">
          <span className="flex-1 text-[13px] text-sub">Albo sprawdź klucz ręcznie:</span>
          <CopyButton text={curl} variant="subtle" label="Kopiuj" />
        </div>
        <pre className="overflow-auto rounded-lg bg-[#172b4d] px-3 py-2.5 font-mono text-xs whitespace-pre-wrap text-[#e6edf6]">
          {curl}
        </pre>
        <p className="mt-1.5 text-xs text-sub">
          Odpowiedź <code className="font-mono">status: ok</code> oznacza, że klucz działa i agent ma dostęp.
        </p>
      </div>
    </div>
  );
}

export function ConnectWizard({
  agent,
  open,
  onOpenChange,
}: {
  agent: AgentDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const active = agent.keys.filter((k) => k.status === 'active');
  const [step, setStep] = useState<Step>(1);
  const [secret, setSecret] = useState<string | null>(null);
  const [choice, setChoice] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<Expiry>(90);
  const [since, setSince] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
    const s = takeSecret(agent.id);
    setSince(Date.now());
    if (s) {
      setSecret(s);
      setStep(2);
    }
  }, [open, agent.id]);

  const create = useMutation({
    mutationFn: () =>
      api<CreatedKeyDto>(`/agents/${agent.id}/keys`, {
        body: { name: name || 'Pakiet startowy', expiresInDays: expiry },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['agent', agent.id] });
      qc.invalidateQueries({ queryKey: ['agents'] });
      setSecret(r.secret);
      setStep(2);
    },
  });

  const close = () => {
    onOpenChange(false);
    // Klucz znika z pamięci razem z oknem.
    window.setTimeout(() => {
      setStep(1);
      setSecret(null);
      setChoice('new');
      setName('');
      create.reset();
    }, 200);
  };

  const next = () => {
    if (step === 1) {
      if (secret || choice === 'existing') setStep(2);
      else create.mutate();
    } else if (step === 2) setStep(3);
    else close();
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      size="lg"
      tone="agent"
      icon={Icons.terminal}
      title={`Połącz agenta ${agent.name}`}
      description="Trzy kroki: klucz, pakiet startowy ze skillem i sprawdzenie, czy agent się połączył."
      footerNote={
        step === 1
          ? 'Pełny klucz zobaczysz tylko w tym oknie'
          : step === 2
            ? 'Krok 3 sprawdzi, czy agent się połączył'
            : 'Możesz zamknąć okno: połączenie pokaże się też w przeglądzie agenta'
      }
      footer={
        <>
          {step > 1 ? (
            <Button variant="subtle" onClick={() => setStep((s) => (s - 1) as Step)}>
              Wstecz
            </Button>
          ) : (
            <Button variant="subtle" onClick={close}>
              Anuluj
            </Button>
          )}
          <Button variant="primary" busy={create.isPending} onClick={next}>
            {step === 1
              ? secret || choice === 'existing'
                ? 'Dalej: pakiet startowy'
                : 'Utwórz klucz i przejdź dalej'
              : step === 2
                ? 'Dalej: test połączenia'
                : 'Gotowe'}
          </Button>
        </>
      }
    >
      <Stepper step={step} />
      {step === 1 ? (
        secret ? (
          <Callout tone="green" title="Klucz jest gotowy">
            Pakiet startowy w następnym kroku zawiera go w pliku .env.
          </Callout>
        ) : (
          <div className="grid gap-4">
            {create.error ? <Alert>{create.error.message}</Alert> : null}
            {active.length ? (
              <RadioCards
                legend="Klucz dla agenta"
                columns={2}
                value={choice}
                onChange={setChoice}
                options={[
                  {
                    value: 'new',
                    label: 'Nowy klucz',
                    description: 'Zalecane: pakiet dostanie klucz w pliku .env.',
                  },
                  {
                    value: 'existing',
                    label: 'Agent ma już klucz',
                    description: `Aktywne: ${active.map((k) => `${k.prefix}…`).join(', ')}. Pakiet bez klucza.`,
                  },
                ]}
              />
            ) : null}
            {choice === 'new' ? (
              <div className="grid gap-x-4 sm:grid-cols-2">
                <Field label="Nazwa klucza" hint="Np. serwer albo środowisko.">
                  {(id, d) => (
                    <Input
                      id={id}
                      autoComplete="off"
                      placeholder="Pakiet startowy"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      aria-describedby={d}
                    />
                  )}
                </Field>
                <Field label="Ważność">
                  {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
                </Field>
              </div>
            ) : (
              <p className="text-[13px] text-sub">
                Agent przeczyta klucz ze zmiennej <code className="font-mono text-xs">{KEY_ENV}</code>.
              </p>
            )}
          </div>
        )
      ) : null}
      {step === 2 ? <StarterKit agent={agent} secret={secret ?? undefined} /> : null}
      {step === 3 ? <Connection agent={agent} since={since} /> : null}
    </Modal>
  );
}
