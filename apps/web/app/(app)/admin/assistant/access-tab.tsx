'use client';

import { type AssistantSettingsDto, ROLE_LABELS, ROLES, type Role } from '@ap/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Field, Input } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { Loading, Panel, Toggle, toInput, usd, useAdminSettings, useSaveSettings } from './shared';

type Form = {
  allowedRoles: Role[];
  mentionsEnabled: boolean;
  answerAgents: boolean;
  monthlyBudgetUsd: string;
  dailyRequestsPerUser: string;
  maxSteps: string;
  maxWritesPerRun: string;
  retentionDays: string;
};

const toForm = (s: AssistantSettingsDto): Form => ({
  allowedRoles: s.allowedRoles,
  mentionsEnabled: s.mentionsEnabled,
  answerAgents: s.answerAgents,
  monthlyBudgetUsd: String(s.monthlyBudgetUsd),
  dailyRequestsPerUser: String(s.dailyRequestsPerUser),
  maxSteps: String(s.maxSteps),
  maxWritesPerRun: String(s.maxWritesPerRun),
  retentionDays: String(s.retentionDays),
});

const ROLE_HINT: Record<Role, string> = {
  admin: 'Pełny asystent z uprawnieniami administratora.',
  member: 'Tworzy i zmienia to, co użytkownik może zmienić sam.',
  viewer: 'Tylko odczyt: wyszukiwanie i podsumowania, bez zmian.',
};

/** Kto może używać agenta, wzmianki, limity kosztów i zapytań, granice jednego przebiegu, przechowywanie. */
export function AssistantAccess() {
  const q = useAdminSettings();
  const save = useSaveSettings();
  const [f, setF] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data && !f) setF(toForm(q.data));
  }, [q.data, f]);
  if (!q.data || !f) return <Loading error={q.error} />;
  const s = q.data;
  const err = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const change = (patch: Partial<Form>) => {
    setSaved(false);
    setF({ ...f, ...patch });
  };
  const n = (v: string) => Number(v.replace(',', '.'));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        ...toInput(s),
        allowedRoles: f.allowedRoles,
        mentionsEnabled: f.mentionsEnabled,
        answerAgents: f.answerAgents,
        monthlyBudgetUsd: n(f.monthlyBudgetUsd),
        dailyRequestsPerUser: n(f.dailyRequestsPerUser),
        maxSteps: n(f.maxSteps),
        maxWritesPerRun: n(f.maxWritesPerRun),
        retentionDays: n(f.retentionDays),
      },
      {
        onSuccess: (x) => {
          setF(toForm(x));
          setSaved(true);
        },
      },
    );
  };
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(s));
  const num = (k: keyof Form, label: string, hint: string, suffix?: string) => (
    <Field label={label} hint={hint} error={err[k]}>
      {(id, d) => (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            aria-describedby={d}
            aria-invalid={!!err[k]}
            inputMode={k === 'monthlyBudgetUsd' ? 'decimal' : 'numeric'}
            value={f[k] as string}
            onChange={(e) => change({ [k]: e.target.value })}
            className="max-w-40"
          />
          {suffix ? <span className="text-[13px] text-sub">{suffix}</span> : null}
        </div>
      )}
    </Field>
  );

  return (
    <form onSubmit={submit} className="grid w-full gap-5">
      {save.error && !Object.keys(err).length ? <Alert>{save.error.message}</Alert> : null}
      <Panel title="Kto może używać agenta">
        <div className="divide-y divide-line">
          {ROLES.map((r) => (
            <Toggle
              key={r}
              checked={f.allowedRoles.includes(r)}
              onChange={(on) =>
                change({
                  allowedRoles: on
                    ? ROLES.filter((x) => x === r || f.allowedRoles.includes(x))
                    : f.allowedRoles.filter((x) => x !== r),
                })
              }
              label={ROLE_LABELS[r]}
              hint={ROLE_HINT[r]}
            />
          ))}
        </div>
        <p className="mt-2 text-[13px] text-sub">
          Agent działa zawsze w imieniu osoby, która go wezwała, i nigdy nie ma szerszych uprawnień niż ona.
        </p>
      </Panel>

      <Panel title="Wzmianki">
        <Toggle
          checked={f.mentionsEnabled}
          onChange={(mentionsEnabled) => change({ mentionsEnabled })}
          label={`Odpowiadaj na @${s.displayName}`}
          hint="W komentarzach zadań, notatek, diagramów, projektów i w czacie. Odpowiedź trafia w to samo miejsce."
        />
        <Toggle
          checked={f.answerAgents}
          onChange={(answerAgents) => change({ answerAgents })}
          label="Odpowiadaj też innym agentom"
          hint="Wyłączone chroni przed pętlami agentów, którzy wzywają się nawzajem."
        />
      </Panel>

      <Panel title="Limity">
        <div className="grid gap-x-6 md:grid-cols-2">
          {num(
            'monthlyBudgetUsd',
            'Budżet miesięczny',
            `0 = bez limitu. W tym miesiącu: ${usd(s.monthCostUsd)}. Po przekroczeniu agent odmawia do końca miesiąca.`,
            'USD',
          )}
          {num(
            'dailyRequestsPerUser',
            'Zapytania dziennie na osobę',
            '0 = bez limitu. Liczą się rozmowy i wzmianki.',
          )}
          {num(
            'maxSteps',
            'Kroki na jedno zapytanie',
            'Ile razy model może wywołać narzędzia, zanim odpowie (1–50).',
          )}
          {num(
            'maxWritesPerRun',
            'Zmiany na jedno zapytanie',
            'Najwięcej zapisów (utworzeń, zmian) w jednym zapytaniu; 0 = agent tylko czyta.',
          )}
          {num(
            'retentionDays',
            'Przechowywanie rozmów',
            'Starsze rozmowy i dziennik zapytań usuwamy automatycznie.',
            'dni',
          )}
        </div>
      </Panel>

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" busy={save.isPending} disabled={!dirty}>
          Zapisz
        </Button>
        {dirty ? (
          <Button variant="subtle" onClick={() => setF(toForm(s))}>
            Odrzuć zmiany
          </Button>
        ) : saved ? (
          <span className="text-[13px] text-green" role="status">
            Zapisano
          </span>
        ) : null}
      </div>
    </form>
  );
}
