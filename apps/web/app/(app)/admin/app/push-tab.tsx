'use client';

import {
  type MobileSettingsDto,
  PUSH_MODE_LABELS,
  PUSH_MODES,
  type PushCredentialsInput,
  type PushCredentialsStatusDto,
  type PushMode,
  type PushRelayInput,
  type PushTestResultDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, type ReactNode, useState } from 'react';
import {
  Alert,
  Button,
  Callout,
  ConfirmDialog,
  Field,
  Input,
  Lozenge,
  RadioCards,
  Spinner,
  SummaryList,
} from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { fmtDay } from '../agents/agent-forms';

const SETTINGS = ['mobile-app-settings'];
const EMPTY: PushCredentialsInput = { keyP8: '', keyId: '', teamId: '', bundleId: '' };

/** Droga wysyłki (ADR-031): bezpośrednio kluczem .p8 albo przez przekaźnik push wydawcy; stan i test. */
export function AppPush() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SETTINGS, queryFn: () => api<MobileSettingsDto>('/mobile/admin/settings') });
  const [view, setView] = useState<PushMode | null>(null);
  const setStatus = (push: PushCredentialsStatusDto) =>
    qc.setQueryData<MobileSettingsDto>(SETTINGS, (s) => (s ? { ...s, push } : s));
  const test = useMutation({
    mutationFn: () => api<PushTestResultDto>('/mobile/admin/push-credentials/test', { body: {} }),
    onSuccess: (r) => setStatus(r.status),
  });
  const switchMode = useMutation({
    mutationFn: (mode: PushMode) =>
      api<PushCredentialsStatusDto>('/mobile/admin/push-mode', { method: 'PUT', body: { mode } }),
    onSuccess: (p) => {
      setStatus(p);
      test.reset();
    },
  });

  if (q.error) return <Alert>{q.error.message}</Alert>;
  if (!q.data)
    return (
      <div className="grid place-items-center py-16 text-sub">
        <Spinner />
      </div>
    );
  const p = q.data.push;
  const shown = view ?? p.mode;
  const ready = shown === 'relay' ? p.relay.configured : p.configured;
  const onSaved = (s: PushCredentialsStatusDto) => {
    setStatus(s);
    test.reset();
  };
  const testBlock = (
    <TestBlock
      busy={test.isPending}
      onTest={() => test.mutate()}
      error={test.error?.message}
      result={test.data}
    />
  );

  return (
    <div className="max-w-2xl">
      <p className="mb-4 text-[13px] text-sub">
        Powiadomienia trafiają do Apple (APNs) kluczem .p8 z konta Apple Developer, na którym jest
        opublikowana aplikacja: bezpośrednio z tego serwera albo przez przekaźnik push wydawcy aplikacji.
        Treść na ekranie blokady ustawiasz w zakładce Zasady.
      </p>
      <RadioCards<PushMode>
        legend="Droga wysyłki"
        value={shown}
        onChange={(v) => {
          setView(v);
          switchMode.reset();
        }}
        columns={2}
        options={PUSH_MODES.map((m) => ({
          value: m,
          label: PUSH_MODE_LABELS[m],
          description:
            m === 'direct'
              ? 'Serwer trzyma klucz .p8 i łączy się z Apple sam.'
              : 'Klucz .p8 zostaje u wydawcy aplikacji; serwer ma tylko klucz przekaźnika.',
          badge:
            p.mode === m ? (
              <Lozenge tone={p.active ? 'green' : 'red'}>{p.active ? 'W użyciu' : 'Brak danych'}</Lozenge>
            ) : null,
        }))}
      />
      {shown !== p.mode ? (
        <Callout tone="blue" title="Ta droga nie jest teraz używana">
          {ready ? (
            <>
              Dane są zapisane. Po przełączeniu nowe powiadomienia pójdą tą drogą; dane drugiej drogi zostają,
              więc wrócić można w każdej chwili.
              <div className="mt-2">
                <Button
                  variant="primary"
                  busy={switchMode.isPending}
                  onClick={() => switchMode.mutate(shown)}
                >
                  Wysyłaj tą drogą
                </Button>
              </div>
            </>
          ) : (
            'Najpierw zapisz dane poniżej. Do czasu przełączenia powiadomienia idą dotychczasową drogą.'
          )}
        </Callout>
      ) : null}
      {switchMode.error ? <Alert>{switchMode.error.message}</Alert> : null}
      {shown === 'direct' ? (
        <DirectSection p={p} active={p.mode === 'direct'} onSaved={onSaved} test={testBlock} />
      ) : (
        <RelaySection p={p} active={p.mode === 'relay'} onSaved={onSaved} test={testBlock} />
      )}
    </div>
  );
}

function TestBlock({
  busy,
  onTest,
  error,
  result,
}: {
  busy: boolean;
  onTest: () => void;
  error?: string;
  result?: PushTestResultDto;
}) {
  return (
    <>
      <Button variant="primary" busy={busy} onClick={onTest}>
        Wyślij test na mój telefon
      </Button>
      {error || result ? (
        <div className="mt-3 basis-full">
          {error ? <Alert>{error}</Alert> : null}
          {result ? (
            <ul className="grid gap-1.5">
              {result.devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2 text-[13px]">
                  <Lozenge tone={d.ok ? 'green' : 'red'}>{d.ok ? 'Wysłano' : 'Błąd'}</Lozenge>
                  <span>{d.name}</span>
                  {d.error ? <code className="font-mono text-sub">{d.error}</code> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function StatusLozenge({ p, active }: { p: PushCredentialsStatusDto; active: boolean }) {
  if (!active) return <Lozenge tone="grey">Nieużywany</Lozenge>;
  if (p.lastError) return <Lozenge tone="red">Błąd</Lozenge>;
  if (p.lastTestOk) return <Lozenge tone="green">Działa</Lozenge>;
  return <Lozenge tone="grey">Nie testowano</Lozenge>;
}

type SectionProps = {
  p: PushCredentialsStatusDto;
  active: boolean;
  onSaved: (s: PushCredentialsStatusDto) => void;
  test: ReactNode;
};

/** Klucz .p8 zapisany na tym serwerze (jak przed ADR-031). */
function DirectSection({ p, active, onSaved, test }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const remove = useMutation({
    mutationFn: () => api<PushCredentialsStatusDto>('/mobile/admin/push-credentials', { method: 'DELETE' }),
    onSuccess: (s) => {
      onSaved(s);
      setRemoving(false);
    },
  });
  return (
    <>
      {p.configured && !editing ? (
        <div className="mb-4 rounded-md border border-line p-4">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-base font-semibold">Klucz APNs</h2>
            <StatusLozenge p={p} active={active} />
          </div>
          <SummaryList
            items={[
              [
                'Key ID',
                <code key="k" className="font-mono">
                  {p.keyId}
                </code>,
              ],
              [
                'Team ID',
                <code key="t" className="font-mono">
                  {p.teamId}
                </code>,
              ],
              [
                'Bundle ID',
                <code key="b" className="font-mono">
                  {p.bundleId}
                </code>,
              ],
              ['Zapisano', p.updatedAt ? fmtDay(p.updatedAt) : '—'],
              [
                'Ostatni test',
                active && p.lastTestAt
                  ? `${ago(p.lastTestAt)} · ${p.lastTestOk ? 'udany' : 'nieudany'}`
                  : '—',
              ],
            ]}
          />
          {active && p.lastError ? (
            <Alert>
              Apple odrzuciło ostatnią wysyłkę: <code className="font-mono">{p.lastError}</code>.{' '}
              {p.lastError.includes('ProviderToken')
                ? 'Sprawdź Key ID, Team ID i czy klucz nie został unieważniony w Apple Developer.'
                : p.lastError.includes('Topic')
                  ? 'Bundle ID nie pasuje do aplikacji albo klucza.'
                  : 'Szczegóły w dokumentacji APNs.'}
            </Alert>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {active ? test : null}
            <Button onClick={() => setEditing(true)}>Zmień klucz</Button>
            <Button variant="subtle" className="text-red" onClick={() => setRemoving(true)}>
              Usuń
            </Button>
          </div>
        </div>
      ) : (
        <CredentialsForm
          replacing={p.configured}
          onCancel={p.configured ? () => setEditing(false) : undefined}
          onSaved={(s) => {
            onSaved(s);
            setEditing(false);
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Usunąć klucz APNs?"
        description={
          active
            ? 'Telefony przestaną dostawać powiadomienia push. Aplikacja dalej działa, a powiadomienia widać po jej otwarciu.'
            : 'Klucz nie jest teraz używany. Bez niego nie wrócisz do wysyłki bezpośredniej bez ponownego wgrania pliku .p8.'
        }
        confirmLabel="Usuń klucz"
        busy={remove.isPending}
        error={remove.error?.message}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

/** Przekaźnik push wydawcy (agents-project-push-api): adres i klucz ap_rly_. */
function RelaySection({ p, active, onSaved, test }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const r = p.relay;
  const remove = useMutation({
    mutationFn: () => api<PushCredentialsStatusDto>('/mobile/admin/push-relay', { method: 'DELETE' }),
    onSuccess: (s) => {
      onSaved(s);
      setRemoving(false);
    },
  });
  return (
    <>
      {r.configured && !editing ? (
        <div className="mb-4 rounded-md border border-line p-4">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-base font-semibold">Przekaźnik push</h2>
            <StatusLozenge p={p} active={active} />
          </div>
          <SummaryList
            items={[
              [
                'Adres',
                <code key="u" className="font-mono">
                  {r.url}
                </code>,
              ],
              ['Klient', r.client ?? '—'],
              ['Zapisano', r.updatedAt ? fmtDay(r.updatedAt) : '—'],
              [
                'Ostatni test',
                active && p.lastTestAt
                  ? `${ago(p.lastTestAt)} · ${p.lastTestOk ? 'udany' : 'nieudany'}`
                  : '—',
              ],
            ]}
          />
          {active && p.lastError ? (
            <Alert>
              Ostatnia wysyłka nie powiodła się: <code className="font-mono">{p.lastError}</code>.{' '}
              {p.lastError === 'RelayUnauthorized'
                ? 'Przekaźnik odrzucił klucz: poproś wydawcę o nowy.'
                : 'Jeśli błąd się powtarza, skontaktuj się z wydawcą aplikacji.'}
            </Alert>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {active ? test : null}
            <Button onClick={() => setEditing(true)}>Zmień</Button>
            <Button variant="subtle" className="text-red" onClick={() => setRemoving(true)}>
              Usuń
            </Button>
          </div>
        </div>
      ) : (
        <RelayForm
          replacing={r.configured}
          defaultUrl={r.url ?? ''}
          onCancel={r.configured ? () => setEditing(false) : undefined}
          onSaved={(s) => {
            onSaved(s);
            setEditing(false);
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Usunąć przekaźnik push?"
        description={
          active
            ? 'Telefony przestaną dostawać powiadomienia push, dopóki nie zapiszesz przekaźnika albo nie przełączysz wysyłki na klucz .p8.'
            : 'Przekaźnik nie jest teraz używany.'
        }
        confirmLabel="Usuń przekaźnik"
        busy={remove.isPending}
        error={remove.error?.message}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function RelayForm({
  replacing,
  defaultUrl,
  onCancel,
  onSaved,
}: {
  replacing: boolean;
  defaultUrl: string;
  onCancel?: () => void;
  onSaved: (s: PushCredentialsStatusDto) => void;
}) {
  const [f, setF] = useState<PushRelayInput>({ url: defaultUrl, key: '' });
  const m = useMutation({
    mutationFn: () => api<PushCredentialsStatusDto>('/mobile/admin/push-relay', { method: 'PUT', body: f }),
    onSuccess: onSaved,
  });
  const err = m.error instanceof ApiError ? m.error.fieldErrors : {};
  const set = (k: keyof PushRelayInput) => (e: ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <form onSubmit={submit} className="rounded-md border border-line p-4">
      <h2 className="mb-1 text-base font-semibold">
        {replacing ? 'Zmień przekaźnik push' : 'Połącz z przekaźnikiem push'}
      </h2>
      <p className="mb-4 text-[13px] text-sub">
        Adres i klucz przekaźnika dostajesz od wydawcy aplikacji. Klucz identyfikuje ten serwer; klucz .p8
        zostaje u wydawcy.
      </p>
      {m.error && !Object.keys(err).length ? <Alert>{m.error.message}</Alert> : null}
      <Field label="Adres przekaźnika" hint="np. https://push.example.com" error={err.url}>
        {(id, d) => (
          <Input
            id={id}
            aria-describedby={d}
            className="font-mono"
            inputMode="url"
            autoComplete="off"
            value={f.url}
            onChange={set('url')}
          />
        )}
      </Field>
      <Field label="Klucz przekaźnika" hint="zaczyna się od ap_rly_" error={err.key}>
        {(id, d) => (
          <Input
            id={id}
            aria-describedby={d}
            className="font-mono"
            type="password"
            autoComplete="off"
            value={f.key}
            onChange={set('key')}
          />
        )}
      </Field>
      <Callout tone="blue" title="Klucz zostaje na serwerze">
        Przed zapisem serwer sprawdza klucz w przekaźniku. Zapisany jest zaszyfrowany i nigdy nie wraca do
        przeglądarki. Zapis nie zmienia drogi wysyłki.
      </Callout>
      <div className="flex gap-2">
        <Button variant="primary" type="submit" busy={m.isPending}>
          Sprawdź i zapisz
        </Button>
        {onCancel ? (
          <Button variant="subtle" onClick={onCancel}>
            Anuluj
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function CredentialsForm({
  replacing,
  onCancel,
  onSaved,
}: {
  replacing: boolean;
  onCancel?: () => void;
  onSaved: (s: PushCredentialsStatusDto) => void;
}) {
  const [f, setF] = useState<PushCredentialsInput>(EMPTY);
  const m = useMutation({
    mutationFn: () =>
      api<PushCredentialsStatusDto>('/mobile/admin/push-credentials', { method: 'PUT', body: f }),
    onSuccess: onSaved,
  });
  const err = m.error instanceof ApiError ? m.error.fieldErrors : {};
  const set = (k: keyof PushCredentialsInput) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });
  /** Plik AuthKey_XXXXXXXXXX.p8: treść do pola, Key ID z nazwy pliku. */
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const keyP8 = (await file.text()).trim();
    const id = /AuthKey_([A-Z0-9]{10})\.p8$/i.exec(file.name)?.[1]?.toUpperCase();
    setF((x) => ({ ...x, keyP8, keyId: x.keyId || id || '' }));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <form onSubmit={submit} className="rounded-md border border-line p-4">
      <h2 className="mb-1 text-base font-semibold">{replacing ? 'Nowy klucz APNs' : 'Połącz z APNs'}</h2>
      <p className="mb-4 text-[13px] text-sub">
        Apple Developer → Certificates, Identifiers & Profiles → Keys → nowy klucz z usługą Apple Push
        Notifications service (APNs). Plik .p8 można pobrać tylko raz.
      </p>
      {m.error && !Object.keys(err).length ? <Alert>{m.error.message}</Alert> : null}
      <Field label="Plik klucza (.p8)" error={err.keyP8}>
        {(id, d) => (
          <>
            <input
              id={`${id}-file`}
              type="file"
              accept=".p8"
              onChange={pick}
              className="mb-2 block text-[13px] text-sub file:mr-3 file:rounded-[3px] file:border-0 file:bg-soft file:px-3 file:py-1.5 file:text-ink"
            />
            <textarea
              id={id}
              aria-describedby={d}
              rows={5}
              spellCheck={false}
              autoComplete="off"
              placeholder={'-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----'}
              className="w-full rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 font-mono text-[12px] outline-none focus:border-blue"
              value={f.keyP8}
              onChange={set('keyP8')}
            />
          </>
        )}
      </Field>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label="Key ID" hint="10 znaków, z nazwy pliku AuthKey_….p8" error={err.keyId}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              className="font-mono"
              value={f.keyId}
              onChange={set('keyId')}
            />
          )}
        </Field>
        <Field label="Team ID" hint="Apple Developer → Membership" error={err.teamId}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              className="font-mono"
              value={f.teamId}
              onChange={set('teamId')}
            />
          )}
        </Field>
      </div>
      <Field label="Bundle ID aplikacji" hint="np. pl.firma.agentsproject" error={err.bundleId}>
        {(id, d) => (
          <Input
            id={id}
            aria-describedby={d}
            className="font-mono"
            value={f.bundleId}
            onChange={set('bundleId')}
          />
        )}
      </Field>
      <Callout tone="blue" title="Klucz zostaje na serwerze">
        Zapisany jest zaszyfrowany i nigdy nie wraca do przeglądarki. Przed zapisem serwer sprawdza, czy da
        się nim podpisać token dla Apple.
      </Callout>
      <div className="flex gap-2">
        <Button variant="primary" type="submit" busy={m.isPending}>
          Zapisz klucz
        </Button>
        {onCancel ? (
          <Button variant="subtle" onClick={onCancel}>
            Anuluj
          </Button>
        ) : null}
      </div>
    </form>
  );
}
