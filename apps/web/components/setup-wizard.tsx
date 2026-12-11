'use client';

import type { MeDto } from '@ap/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { H, PasswordPair, useSubmit } from './auth-forms';
import { RecoveryCodes, TotpEnroll } from './totp';
import { Alert, Button, cx } from './ui';

type Step = 'password' | 'totp' | 'codes';

function Steps({ steps, current }: { steps: { id: Step; label: string }[]; current: Step }) {
  const at = steps.findIndex((s) => s.id === current);
  return (
    <ol className="mb-5 flex items-center justify-center gap-2 text-xs" aria-label="Kroki konfiguracji">
      {steps.map((s, i) => (
        <li key={s.id} className="flex items-center gap-2" aria-current={i === at ? 'step' : undefined}>
          {i > 0 ? <span aria-hidden className="h-px w-5 bg-line" /> : null}
          <span
            className={cx(
              'grid size-5 place-items-center rounded-full text-[11px] font-semibold',
              i < at ? 'bg-green text-on-accent' : i === at ? 'bg-blue text-on-accent' : 'bg-soft text-sub',
            )}
          >
            {i < at ? '✓' : i + 1}
          </span>
          <span className={i === at ? 'font-medium' : 'text-sub'}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Konfiguracja konta przed wejściem do aplikacji: własne hasło (gdy konto ma hasło tymczasowe),
 * aplikacja uwierzytelniająca i kody zapasowe.
 */
export function SetupWizard({ me }: { me: MeDto }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(me.setup === 'password' ? 'password' : 'totp');
  const [codes, setCodes] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const s = useSubmit();
  const steps = [
    ...(me.setup === 'password' ? [{ id: 'password' as const, label: 'Hasło' }] : []),
    { id: 'totp' as const, label: 'Aplikacja' },
    { id: 'codes' as const, label: 'Kody zapasowe' },
  ];
  const mismatch = touched && password !== confirm;

  const savePassword = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (password !== confirm) return;
    s.run(async () => {
      await api('/auth/setup/password', { body: { newPassword: password } });
      setStep('totp');
    });
  };
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
    router.refresh();
  };

  return (
    <div>
      <H>Skonfiguruj konto</H>
      <Steps steps={steps} current={step} />
      {step === 'password' ? (
        <form onSubmit={savePassword} noValidate>
          <p className="mb-4 text-[13px] text-sub">
            Administrator założył Ci konto z hasłem tymczasowym. Ustaw własne hasło, którego nie zna nikt poza
            Tobą.
          </p>
          {s.error && !s.error.fieldErrors.newPassword ? <Alert>{s.error.message}</Alert> : null}
          <PasswordPair
            password={password}
            setPassword={setPassword}
            confirm={confirm}
            setConfirm={setConfirm}
            error={s.error?.fieldErrors.newPassword}
            mismatch={mismatch}
          />
          <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
            Zapisz hasło i przejdź dalej
          </Button>
        </form>
      ) : step === 'totp' ? (
        <>
          <p className="mb-4 text-[13px] text-sub">
            Weryfikacja dwuetapowa jest wymagana dla wszystkich kont. Przy logowaniu, oprócz hasła, podasz kod
            z telefonu.
          </p>
          <TotpEnroll
            onEnabled={(c) => {
              setCodes(c);
              setStep('codes');
            }}
          />
        </>
      ) : (
        <RecoveryCodes
          codes={codes}
          confirmLabel="Przejdź do aplikacji"
          onConfirm={() => {
            router.replace('/');
            router.refresh();
          }}
        />
      )}
      {step !== 'codes' ? (
        <p className="mt-5 text-center text-[13px] text-sub">
          Zalogowano jako {me.email}.{' '}
          <button type="button" onClick={logout} className="cursor-pointer text-blue hover:underline">
            Wyloguj
          </button>
        </p>
      ) : null}
    </div>
  );
}
