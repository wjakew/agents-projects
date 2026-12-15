'use client';

import {
  MAIL_PRESET_INFO,
  MAIL_PRESETS,
  type MailPreset,
  type MailSecurity,
  type MailSettingsDto,
  type MailTestResultDto,
  type UpdateMailSettingsInput,
} from '@ap/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Callout, CopyButton, cx, Field, Input, Lozenge } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { Loading, OVERVIEW, useOverview, useSetSettings } from './shared';

type Form = {
  preset: MailPreset;
  host: string;
  port: string;
  security: MailSecurity;
  username: string;
  password: string;
  fromName: string;
  fromAddress: string;
  replyTo: string;
  dailyLimit: string;
};

const toForm = (s: MailSettingsDto): Form => ({
  preset: s.preset,
  host: s.host ?? '',
  port: s.port ? String(s.port) : '',
  security: s.security,
  username: s.username ?? '',
  password: '',
  fromName: s.fromName,
  fromAddress: s.fromAddress,
  replyTo: s.replyTo ?? '',
  dailyLimit: String(s.dailyLimit),
});

const SECURITY: Record<MailSecurity, string> = {
  starttls: 'STARTTLS (port 587)',
  tls: 'TLS (port 465)',
  none: 'Bez szyfrowania (tylko lokalnie)',
};
const PRESET_LABEL = (p: MailPreset) =>
  p === 'env' ? { label: 'Z pliku .env', hint: 'SMTP_URL i MAIL_FROM' } : MAIL_PRESET_INFO[p];

/** Dostawca e-mail: gotowe ustawienia, dane SMTP, nadawca, limit dzienny, test i adres webhooka zwrotów. */
export function MailProvider() {
  const q = useOverview();
  const qc = useQueryClient();
  const setSettings = useSetSettings();
  const [f, setF] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data && !f) setF(toForm(q.data.settings));
  }, [q.data, f]);

  const save = useMutation({
    mutationFn: (body: UpdateMailSettingsInput) =>
      api<MailSettingsDto>('/admin/mail/settings', { method: 'PUT', body }),
    onSuccess: (s) => {
      setSettings(s);
      setF(toForm(s));
      setSaved(true);
      test.reset();
    },
  });
  const test = useMutation({
    mutationFn: () => api<MailTestResultDto>('/admin/mail/test', { body: {} }),
    onSuccess: (r) => {
      setSettings(r.settings);
      void qc.invalidateQueries({ queryKey: OVERVIEW });
    },
  });

  if (!q.data || !f) return <Loading error={q.error} />;
  const s = q.data.settings;
  const err = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const set = (k: keyof Form) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSaved(false);
    setF({ ...f, [k]: e.target.value });
  };
  const pick = (preset: MailPreset) => {
    setSaved(false);
    if (preset === 'env') return setF({ ...f, preset });
    const p = MAIL_PRESET_INFO[preset];
    setF({
      ...f,
      preset,
      host: p.host || (preset === f.preset ? f.host : ''),
      port: String(p.port),
      security: p.security,
      username: p.username || (preset === f.preset ? f.username : ''),
      dailyLimit: String(p.dailyLimit),
    });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const env = f.preset === 'env';
    save.mutate({
      preset: f.preset,
      ...(env
        ? {}
        : {
            host: f.host,
            port: f.port ? Number(f.port) : undefined,
            security: f.security,
            username: f.username,
            ...(f.password ? { password: f.password } : {}),
          }),
      fromName: f.fromName,
      fromAddress: f.fromAddress,
      replyTo: f.replyTo || null,
      dailyLimit: Number(f.dailyLimit || 0),
    });
  };
  const env = f.preset === 'env';
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(s));

  return (
    <form onSubmit={submit} className="w-full">
      <fieldset className="mb-5">
        <legend className="mb-1.5 text-xs font-semibold text-sub">Dostawca</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {MAIL_PRESETS.map((p) => {
            const info = PRESET_LABEL(p);
            const on = f.preset === p;
            return (
              <label
                key={p}
                className={cx(
                  'cursor-pointer rounded-lg border px-3 py-2.5 transition',
                  on
                    ? 'border-blue bg-bluebg shadow-[inset_0_0_0_1px_var(--blue)]'
                    : 'border-line hover:border-sub/50 hover:bg-soft',
                )}
              >
                <input type="radio" name="preset" className="sr-only" checked={on} onChange={() => pick(p)} />
                <span className="block text-sm font-medium">{info.label}</span>
                <span className="block text-xs text-sub">{info.hint}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {save.error && !Object.keys(err).length ? <Alert>{save.error.message}</Alert> : null}

      <div className="grid gap-x-6 md:grid-cols-2">
        <div>
          {env ? (
            <Callout tone="blue" title="Serwer z pliku .env">
              Wiadomości idą przez SMTP_URL. W środowisku programisty to Mailpit (podgląd na localhost:8025).
            </Callout>
          ) : (
            <>
              <Field label="Serwer SMTP" error={err.host}>
                {(id, d) => (
                  <Input
                    id={id}
                    aria-describedby={d}
                    aria-invalid={!!err.host}
                    value={f.host}
                    onChange={set('host')}
                    placeholder="smtp.example.com"
                    autoComplete="off"
                  />
                )}
              </Field>
              <div className="grid grid-cols-2 gap-x-3">
                <Field label="Port" error={err.port}>
                  {(id, d) => (
                    <Input
                      id={id}
                      aria-describedby={d}
                      inputMode="numeric"
                      value={f.port}
                      onChange={set('port')}
                    />
                  )}
                </Field>
                <Field label="Szyfrowanie">
                  {(id) => (
                    <select
                      id={id}
                      value={f.security}
                      onChange={set('security')}
                      className="h-10 w-full rounded-[3px] border-2 border-line bg-bg px-2 text-base outline-none focus:border-blue"
                    >
                      {(Object.keys(SECURITY) as MailSecurity[]).map((k) => (
                        <option key={k} value={k}>
                          {SECURITY[k]}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
              <Field
                label="Login"
                hint={
                  f.preset === 'brevo'
                    ? 'Brevo → SMTP & API → SMTP: login w postaci …@smtp-brevo.com'
                    : undefined
                }
                error={err.username}
              >
                {(id, d) => (
                  <Input
                    id={id}
                    aria-describedby={d}
                    value={f.username}
                    onChange={set('username')}
                    autoComplete="off"
                  />
                )}
              </Field>
              <Field
                label="Hasło lub klucz SMTP"
                hint={
                  s.hasPassword
                    ? 'Zapisane zaszyfrowane. Zostaw puste, żeby nie zmieniać.'
                    : 'Zapisane zaszyfrowane; nie wraca do przeglądarki.'
                }
                error={err.password}
              >
                {(id, d) => (
                  <Input
                    id={id}
                    aria-describedby={d}
                    type="password"
                    value={f.password}
                    onChange={set('password')}
                    placeholder={s.hasPassword ? '••••••••••' : ''}
                    autoComplete="new-password"
                  />
                )}
              </Field>
            </>
          )}
        </div>
        <div>
          <Field label="Nazwa nadawcy" error={err.fromName}>
            {(id, d) => <Input id={id} aria-describedby={d} value={f.fromName} onChange={set('fromName')} />}
          </Field>
          <Field
            label="Adres nadawcy"
            hint="Domena musi być zweryfikowana u dostawcy (SPF i DKIM)."
            error={err.fromAddress}
          >
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!err.fromAddress}
                type="email"
                value={f.fromAddress}
                onChange={set('fromAddress')}
              />
            )}
          </Field>
          <Field label="Odpowiedzi na adres (opcjonalnie)" error={err.replyTo}>
            {(id, d) => (
              <Input id={id} aria-describedby={d} type="email" value={f.replyTo} onChange={set('replyTo')} />
            )}
          </Field>
          <Field
            label="Dzienny limit wysyłki"
            hint="0 = bez limitu. Licznik zeruje się o północy (Europe/Warsaw)."
            error={err.dailyLimit}
          >
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                inputMode="numeric"
                value={f.dailyLimit}
                onChange={set('dailyLimit')}
              />
            )}
          </Field>
        </div>
      </div>

      {s.webhookUrl && s.preset === f.preset ? (
        <div className="mb-5 rounded-md border border-line p-4">
          <h2 className="mb-1 text-base font-semibold">Zwroty i zgłoszenia spamu</h2>
          <p className="mb-2 text-[13px] text-sub">
            Wklej adres w Brevo → Transactional → Settings → Webhook i zaznacz zdarzenia: Hard bounce, Invalid
            email, Blocked, Spam, Unsubscribed. Adresy, które odbiją wiadomość, trafią do blokad.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 rounded-[3px] bg-soft px-2 py-1.5 font-mono text-[12px] break-all">
              {s.webhookUrl}
            </code>
            <CopyButton text={s.webhookUrl} />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" type="submit" busy={save.isPending} disabled={!dirty}>
          Zapisz ustawienia
        </Button>
        <Button busy={test.isPending} disabled={dirty} onClick={() => test.mutate()}>
          Wyślij test na mój adres
        </Button>
        <span aria-live="polite" className="text-[13px]">
          {saved && !dirty ? <span className="text-green">Zapisano.</span> : null}
          {dirty ? <span className="text-sub">Zapisz, zanim wyślesz test.</span> : null}
        </span>
      </div>
      {test.error ? (
        <div className="mt-3">
          <Alert>{test.error.message}</Alert>
        </div>
      ) : null}
      {test.data ? (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px]" aria-live="polite">
          {test.data.ok ? (
            <>
              <Lozenge tone="green">Wysłano</Lozenge>Dostawca przyjął wiadomość w {Math.round(test.data.ms)}{' '}
              ms. Sprawdź skrzynkę.
            </>
          ) : (
            <>
              <Lozenge tone="red">Błąd</Lozenge>
              <span className="text-red">{test.data.error}</span>
            </>
          )}
        </p>
      ) : null}
    </form>
  );
}
