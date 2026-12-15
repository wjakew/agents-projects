'use client';

import {
  MOBILE_LIMITS,
  type MobileSettingsDto,
  PUSH_CONTENT_MODE_LABELS,
  PUSH_CONTENT_MODES,
  type PushContentMode,
  type UpdateMobileSettingsInput,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Alert, Button, ConfirmDialog, Field, Input, RadioCards, Spinner } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

const KEY = ['mobile-app-settings'];

type Form = {
  name: string;
  enabled: boolean;
  minAppVersion: string;
  idleDays: string;
  maxDays: string;
  requireBiometric: boolean;
  requireAttest: boolean;
  appId: string;
  pushContentMode: PushContentMode;
  pinnedSpki: string;
};

const toForm = (s: MobileSettingsDto): Form => ({
  name: s.name,
  enabled: s.enabled,
  minAppVersion: s.minAppVersion,
  idleDays: String(s.idleDays),
  maxDays: String(s.maxDays),
  requireBiometric: s.requireBiometric,
  requireAttest: s.requireAttest,
  appId: s.appId ?? '',
  pushContentMode: s.pushContentMode,
  pinnedSpki: s.pinnedSpki.join('\n'),
});

/** Tylko zmienione pola: zdarzenie audytu pokazuje dokładnie to, co administrator zmienił. */
function diff(s: MobileSettingsDto, f: Form): UpdateMobileSettingsInput {
  const out: UpdateMobileSettingsInput = {};
  if (f.name.trim() !== s.name) out.name = f.name.trim();
  if (f.enabled !== s.enabled) out.enabled = f.enabled;
  if (f.minAppVersion.trim() !== s.minAppVersion) out.minAppVersion = f.minAppVersion.trim();
  if (Number(f.idleDays) !== s.idleDays) out.idleDays = Number(f.idleDays);
  if (Number(f.maxDays) !== s.maxDays) out.maxDays = Number(f.maxDays);
  if (f.requireBiometric !== s.requireBiometric) out.requireBiometric = f.requireBiometric;
  if (f.requireAttest !== s.requireAttest) out.requireAttest = f.requireAttest;
  const appId = f.appId.trim() || null;
  if (appId !== s.appId) out.appId = appId;
  if (f.pushContentMode !== s.pushContentMode) out.pushContentMode = f.pushContentMode;
  const spki = f.pinnedSpki
    .split(/\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (spki.join() !== s.pinnedSpki.join()) out.pinnedSpki = spki;
  return out;
}

function Toggle({
  id,
  checked,
  onChange,
  label,
  hint,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: ReactNode;
}) {
  return (
    <label htmlFor={id} className="mb-4 flex cursor-pointer items-start gap-2.5">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--blue)]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs leading-relaxed text-sub">{hint}</span>
      </span>
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line py-5 first:pt-0 last:border-0">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function AppSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<MobileSettingsDto>('/mobile/admin/settings') });
  const [form, setForm] = useState<Form | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data) setForm(toForm(q.data));
  }, [q.data]);
  const m = useMutation({
    mutationFn: (b: UpdateMobileSettingsInput) =>
      api<MobileSettingsDto>('/mobile/admin/settings', { method: 'PATCH', body: b }),
    onSuccess: (s) => {
      qc.setQueryData(KEY, s);
      setConfirmOff(false);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 3000);
    },
  });

  if (q.error) return <Alert>{q.error.message}</Alert>;
  if (!q.data || !form)
    return (
      <div className="grid place-items-center py-16 text-sub">
        <Spinner />
      </div>
    );
  const s = q.data;
  const changes = diff(s, form);
  const dirty = Object.keys(changes).length > 0;
  const err = m.error instanceof ApiError ? m.error.fieldErrors : {};
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (changes.enabled === false) setConfirmOff(true);
    else m.mutate(changes);
  };

  return (
    <form onSubmit={submit} className="max-w-2xl">
      {saved ? <Alert tone="green">Zapisano zasady aplikacji mobilnej.</Alert> : null}
      {m.error && !Object.keys(err).length ? <Alert>{m.error.message}</Alert> : null}
      {!s.enabled ? (
        <Alert tone="amber">
          Aplikacja mobilna jest wyłączona: żadne urządzenie nie połączy się z serwerem.
        </Alert>
      ) : null}

      <Section title="Instancja">
        <Field label="Nazwa pokazywana w aplikacji" hint="Widać ją przed logowaniem." error={err.name}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              aria-invalid={!!err.name}
              maxLength={MOBILE_LIMITS.nameMax}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
            />
          )}
        </Field>
        <p className="mb-4 text-xs text-sub">
          Identyfikator instancji: <code className="font-mono text-ink">{s.instanceId}</code>. Aplikacja
          ostrzega, gdy pod zapisanym adresem odpowie serwer z innym identyfikatorem.
        </p>
        <Toggle
          id="mobile-enabled"
          checked={form.enabled}
          onChange={(v) => set('enabled', v)}
          label="Aplikacja mobilna włączona"
          hint="Wyłączenie działa natychmiast dla wszystkich kluczy i urządzeń."
        />
        <Field
          label="Minimalna wersja aplikacji"
          hint="Starsze wersje dostaną prośbę o aktualizację (odpowiedź 426)."
          error={err.minAppVersion}
        >
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              aria-invalid={!!err.minAppVersion}
              className="w-40"
              inputMode="decimal"
              value={form.minAppVersion}
              onChange={(e) => set('minAppVersion', e.target.value)}
            />
          )}
        </Field>
      </Section>

      <Section title="Sesje">
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field
            label="Wyloguj po bezczynności (dni)"
            hint="Bez otwarcia aplikacji przez tyle dni."
            error={err.idleDays}
          >
            {(id, d) => (
              <Input
                id={id}
                type="number"
                min={1}
                max={MOBILE_LIMITS.idleDaysMax}
                aria-describedby={d}
                aria-invalid={!!err.idleDays}
                value={form.idleDays}
                onChange={(e) => set('idleDays', e.target.value)}
              />
            )}
          </Field>
          <Field label="Bezwzględny limit sesji (dni)" hint="0 = bez limitu." error={err.maxDays}>
            {(id, d) => (
              <Input
                id={id}
                type="number"
                min={0}
                max={MOBILE_LIMITS.maxDaysMax}
                aria-describedby={d}
                aria-invalid={!!err.maxDays}
                value={form.maxDays}
                onChange={(e) => set('maxDays', e.target.value)}
              />
            )}
          </Field>
        </div>
        <Toggle
          id="mobile-biometric"
          checked={form.requireBiometric}
          onChange={(v) => set('requireBiometric', v)}
          label="Wymagaj Face ID albo kodu telefonu przy otwarciu"
          hint="Chroni dane, gdy ktoś weźmie odblokowany telefon."
        />
      </Section>

      <Section title="Oryginalna aplikacja (App Attest)">
        <Field
          label="Identyfikator aplikacji"
          hint="Team ID i Bundle ID z Apple Developer, np. ABCDE12345.pl.firma.agents. Gdy jest podany, serwer sprawdza poświadczenia Apple przy logowaniu."
          error={err.appId}
        >
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              aria-invalid={!!err.appId}
              className="font-mono"
              spellCheck={false}
              placeholder="ABCDE12345.pl.firma.agents"
              value={form.appId}
              onChange={(e) => set('appId', e.target.value)}
            />
          )}
        </Field>
        <Toggle
          id="mobile-attest"
          checked={form.requireAttest}
          onChange={(v) => set('requireAttest', v)}
          label="Wymagaj App Attest przy logowaniu"
          hint="Blokuje skrypty i zmodyfikowane aplikacje udające oryginał. Nie zaloguje się symulator ani starsze urządzenia bez App Attest; kompilacje z Xcode na telefonie działają."
        />
      </Section>

      <Section title="Powiadomienia push">
        <RadioCards
          legend="Treść na ekranie blokady"
          value={form.pushContentMode}
          onChange={(v) => set('pushContentMode', v)}
          options={PUSH_CONTENT_MODES.map((v) => ({
            value: v,
            label: PUSH_CONTENT_MODE_LABELS[v],
            description:
              v === 'private'
                ? 'Apple widzi tylko „Nowe powiadomienie”; treść pobiera aplikacja z serwera.'
                : v === 'title'
                  ? 'Apple widzi typ powiadomienia i klucz obiektu, np. AP-142.'
                  : 'Apple widzi tytuł i fragment treści.',
          }))}
        />
      </Section>

      <Section title="Przypinanie certyfikatu (zaawansowane)">
        <Field
          label="Skróty SPKI (SHA-256, base64), po jednym w linii"
          hint="Puste = bez przypinania. Przy automatycznie odnawianych certyfikatach (np. Let's Encrypt) klucz może się zmienić i odciąć aplikację."
          error={err.pinnedSpki ?? Object.entries(err).find(([p]) => p.startsWith('pinnedSpki'))?.[1]}
        >
          {(id, d) => (
            <textarea
              id={id}
              aria-describedby={d}
              rows={3}
              spellCheck={false}
              className="w-full rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 font-mono text-[13px] outline-none focus:border-blue"
              value={form.pinnedSpki}
              onChange={(e) => set('pinnedSpki', e.target.value)}
            />
          )}
        </Field>
      </Section>

      <div className="sticky bottom-0 flex gap-2 border-t border-line bg-bg py-3">
        <Button variant="primary" type="submit" busy={m.isPending} disabled={!dirty}>
          Zapisz zasady
        </Button>
        <Button variant="subtle" disabled={!dirty || m.isPending} onClick={() => setForm(toForm(s))}>
          Odrzuć zmiany
        </Button>
      </div>

      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        tone="amber"
        title="Wyłączyć aplikację mobilną?"
        description="Wszystkie urządzenia od razu stracą połączenie z serwerem. Możesz ją później włączyć z powrotem."
        confirmLabel="Wyłącz i zapisz"
        busy={m.isPending}
        onConfirm={() => m.mutate(changes)}
      />
    </form>
  );
}
