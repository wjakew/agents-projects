'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { PasswordPair, useSubmit } from './auth-forms';
import { Alert, Button, Field, Input } from './ui';

/** Kreator pierwszego uruchomienia: konto administratora, potem /setup (TOTP i kody zapasowe). */
export function OnboardingForm({ tokenRequired }: { tokenRequired: boolean }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [token, setToken] = useState('');
  const [touched, setTouched] = useState(false);
  const s = useSubmit();
  const mismatch = touched && password !== confirm;
  const fe = s.error?.fieldErrors ?? {};

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (password !== confirm) return;
    s.run(async () => {
      await api('/onboarding/admin', {
        body: { name, email, password, ...(tokenRequired ? { token } : {}) },
      });
      router.replace('/setup');
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <p className="mb-1 text-center text-[11px] font-semibold tracking-[0.12em] text-blue uppercase">
        Pierwsze uruchomienie
      </p>
      <h1 className="mb-1.5 text-center text-lg font-semibold">Utwórz konto administratora</h1>
      <p className="mb-6 text-center text-[13px] text-sub">
        Administrator zaprasza ludzi, tworzy agentów i klucze API. Kolejne osoby dodasz już w aplikacji.
      </p>
      {s.error && !Object.keys(fe).length ? <Alert>{s.error.message}</Alert> : null}
      {tokenRequired ? (
        <Field
          label="Token konfiguracji *"
          error={fe.token}
          hint="Wartość SETUP_TOKEN z konfiguracji serwera. Chroni kreator przed obcymi."
        >
          {(id, d) => (
            <Input
              id={id}
              autoComplete="off"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-invalid={!!fe.token}
              aria-describedby={d}
              className="font-mono"
            />
          )}
        </Field>
      ) : null}
      <Field label="Imię i nazwisko *" error={fe.name}>
        {(id, d) => (
          <Input
            id={id}
            autoComplete="name"
            required
            autoFocus={!tokenRequired}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!fe.name}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field label="E-mail *" error={fe.email}>
        {(id, d) => (
          <Input
            id={id}
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!fe.email}
            aria-describedby={d}
          />
        )}
      </Field>
      <PasswordPair
        password={password}
        setPassword={setPassword}
        confirm={confirm}
        setConfirm={setConfirm}
        error={fe.password}
        mismatch={mismatch}
      />
      <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
        Utwórz konto i przejdź dalej
      </Button>
      <p className="mt-4 text-center text-xs text-sub">
        Następny krok: weryfikacja dwuetapowa w aplikacji uwierzytelniającej.
      </p>
    </form>
  );
}
