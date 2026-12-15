'use client';

import type {
  MobileSettingsDto,
  PushCredentialsInput,
  PushCredentialsStatusDto,
  PushTestResultDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useState } from 'react';
import {
  Alert,
  Button,
  Callout,
  ConfirmDialog,
  Field,
  Input,
  Lozenge,
  Spinner,
  SummaryList,
} from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { fmtDay } from '../agents/agent-forms';

const SETTINGS = ['mobile-app-settings'];
const EMPTY: PushCredentialsInput = { keyP8: '', keyId: '', teamId: '', bundleId: '' };

/** Dane APNs (klucz .p8 z Apple Developer), stan wysyłki i testowe powiadomienie. */
export function AppPush() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SETTINGS, queryFn: () => api<MobileSettingsDto>('/mobile/admin/settings') });
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const setStatus = (push: PushCredentialsStatusDto) =>
    qc.setQueryData<MobileSettingsDto>(SETTINGS, (s) => (s ? { ...s, push } : s));
  const test = useMutation({
    mutationFn: () => api<PushTestResultDto>('/mobile/admin/push-credentials/test', { body: {} }),
    onSuccess: (r) => setStatus(r.status),
  });
  const remove = useMutation({
    mutationFn: () => api<PushCredentialsStatusDto>('/mobile/admin/push-credentials', { method: 'DELETE' }),
    onSuccess: (p) => {
      setStatus(p);
      setRemoving(false);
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

  return (
    <div className="max-w-2xl">
      <p className="mb-4 text-[13px] text-sub">
        Serwer wysyła powiadomienia prosto do Apple (APNs) kluczem .p8 z konta Apple Developer, na którym jest
        opublikowana aplikacja. Jeden klucz obsługuje wersje z App Store, TestFlight i z Xcode. Treść na
        ekranie blokady ustawiasz w zakładce Zasady.
      </p>
      {p.configured && !editing ? (
        <>
          <div className="mb-4 rounded-md border border-line p-4">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-base font-semibold">Klucz APNs</h2>
              {p.lastError ? (
                <Lozenge tone="red">Błąd</Lozenge>
              ) : p.lastTestOk ? (
                <Lozenge tone="green">Działa</Lozenge>
              ) : (
                <Lozenge tone="grey">Nie testowano</Lozenge>
              )}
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
                  p.lastTestAt ? `${ago(p.lastTestAt)} · ${p.lastTestOk ? 'udany' : 'nieudany'}` : '—',
                ],
              ]}
            />
            {p.lastError ? (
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
              <Button variant="primary" busy={test.isPending} onClick={() => test.mutate()}>
                Wyślij test na mój telefon
              </Button>
              <Button onClick={() => setEditing(true)}>Zmień klucz</Button>
              <Button variant="subtle" className="text-red" onClick={() => setRemoving(true)}>
                Usuń
              </Button>
            </div>
          </div>
          {test.error ? <Alert>{test.error.message}</Alert> : null}
          {test.data ? (
            <ul className="mb-4 grid gap-1.5">
              {test.data.devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2 text-[13px]">
                  <Lozenge tone={d.ok ? 'green' : 'red'}>{d.ok ? 'Wysłano' : 'Błąd'}</Lozenge>
                  <span>{d.name}</span>
                  {d.error ? <code className="font-mono text-sub">{d.error}</code> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <CredentialsForm
          replacing={p.configured}
          onCancel={p.configured ? () => setEditing(false) : undefined}
          onSaved={(s) => {
            setStatus(s);
            setEditing(false);
            test.reset();
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Usunąć klucz APNs?"
        description="Telefony przestaną dostawać powiadomienia push. Aplikacja dalej działa, a powiadomienia widać po jej otwarciu."
        confirmLabel="Usuń klucz"
        busy={remove.isPending}
        error={remove.error?.message}
        onConfirm={() => remove.mutate()}
      />
    </div>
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
