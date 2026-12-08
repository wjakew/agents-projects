'use client';

import { type InvitationPreviewDto, PASSWORD_MIN, ROLE_LABELS } from '@ap/shared';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api, safeNext } from '@/lib/api';
import { Alert, Button, Field, Input, Spinner } from './ui';

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'Brak połączenia z serwerem. Spróbuj ponownie.'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

const H = ({ children }: { children: React.ReactNode }) => (
  <h1 className="mb-5 text-center text-base font-semibold">{children}</h1>
);

function PasswordPair({
  password,
  setPassword,
  confirm,
  setConfirm,
  error,
  mismatch,
}: {
  password: string;
  setPassword: (v: string) => void;
  confirm: string;
  setConfirm: (v: string) => void;
  error?: string;
  mismatch: boolean;
}) {
  return (
    <>
      <Field label="Hasło *" error={error} hint={`Co najmniej ${PASSWORD_MIN} znaków.`}>
        {(id, d) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field label="Powtórz hasło *" error={mismatch ? 'Hasła nie są takie same' : undefined}>
        {(id, d) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={mismatch}
            aria-describedby={d}
          />
        )}
      </Field>
    </>
  );
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const s = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/auth/login', { body: { email, password } });
      router.replace(safeNext(params.get('next')));
      router.refresh();
    });
  };
  return (
    <form onSubmit={submit} noValidate>
      <H>Zaloguj się, aby kontynuować</H>
      {params.get('reset') === '1' ? (
        <Alert tone="green">Hasło zmienione. Zaloguj się nowym hasłem.</Alert>
      ) : null}
      {s.error && !Object.keys(s.error.fieldErrors).length ? <Alert>{s.error.message}</Alert> : null}
      <Field label="E-mail" error={s.error?.fieldErrors.email}>
        {(id, d) => (
          <Input
            id={id}
            type="email"
            autoComplete="username"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!s.error?.fieldErrors.email}
            aria-describedby={d}
          />
        )}
      </Field>
      <Field label="Hasło" error={s.error?.fieldErrors.password}>
        {(id, d) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!s.error?.fieldErrors.password}
            aria-describedby={d}
          />
        )}
      </Field>
      <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
        Zaloguj się
      </Button>
      <p className="mt-5 text-center text-[13px]">
        <Link href="/reset-password" className="text-blue hover:underline">
          Nie pamiętasz hasła?
        </Link>
      </p>
      <p className="mt-3 text-center text-xs text-sub">
        Konto zakładasz przez zaproszenie od administratora.
      </p>
    </form>
  );
}

export function AcceptInviteForm() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<InvitationPreviewDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const s = useSubmit();
  useEffect(() => {
    api<InvitationPreviewDto>(`/invitations/token/${encodeURIComponent(token)}`)
      .then(setPreview)
      .catch((e: Error) => setLoadError(e.message));
  }, [token]);
  const mismatch = touched && confirm !== password;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (confirm !== password) return;
    s.run(async () => {
      await api(`/invitations/token/${encodeURIComponent(token)}/accept`, { body: { name, password } });
      router.replace('/');
      router.refresh();
    });
  };
  if (loadError)
    return (
      <div className="text-center">
        <H>Zaproszenie nieaktywne</H>
        <p className="mb-5 text-sub">{loadError}. Poproś administratora o nowe zaproszenie.</p>
        <Link href="/login" className="text-blue hover:underline">
          Przejdź do logowania
        </Link>
      </div>
    );
  if (!preview)
    return (
      <p className="flex items-center justify-center gap-2 text-sub">
        <Spinner /> Sprawdzanie zaproszenia…
      </p>
    );
  return (
    <form onSubmit={submit} noValidate>
      <H>Załóż konto</H>
      <p className="mb-5 text-center text-sub">
        Zaproszenie dla <b className="text-ink">{preview.email}</b> z rolą {ROLE_LABELS[preview.role]}.
      </p>
      {s.error && !Object.keys(s.error.fieldErrors).length ? <Alert>{s.error.message}</Alert> : null}
      <Field label="Imię i nazwisko *" error={s.error?.fieldErrors.name}>
        {(id, d) => (
          <Input
            id={id}
            autoComplete="name"
            autoFocus
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!s.error?.fieldErrors.name}
            aria-describedby={d}
          />
        )}
      </Field>
      <PasswordPair
        password={password}
        setPassword={setPassword}
        confirm={confirm}
        setConfirm={setConfirm}
        error={s.error?.fieldErrors.password}
        mismatch={mismatch}
      />
      <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
        Załóż konto i zaloguj
      </Button>
    </form>
  );
}

export function RequestResetForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const s = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      await api('/auth/password-reset', { body: { email } });
      setSent(true);
    });
  };
  if (sent)
    return (
      <div className="text-center">
        <H>Sprawdź skrzynkę</H>
        <p className="mb-5 text-sub">
          Jeśli konto <b className="text-ink">{email}</b> istnieje, wysłaliśmy link do ustawienia nowego
          hasła. Link jest ważny 1 godzinę.
        </p>
        <Link href="/login" className="text-blue hover:underline">
          Wróć do logowania
        </Link>
      </div>
    );
  return (
    <form onSubmit={submit} noValidate>
      <H>Nie pamiętasz hasła?</H>
      <p className="mb-5 text-center text-sub">Wyślemy link do ustawienia nowego hasła.</p>
      {s.error && !Object.keys(s.error.fieldErrors).length ? <Alert>{s.error.message}</Alert> : null}
      <Field label="E-mail" error={s.error?.fieldErrors.email}>
        {(id, d) => (
          <Input
            id={id}
            type="email"
            autoComplete="username"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!s.error?.fieldErrors.email}
            aria-describedby={d}
          />
        )}
      </Field>
      <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
        Wyślij link
      </Button>
      <p className="mt-5 text-center text-[13px]">
        <Link href="/login" className="text-blue hover:underline">
          Wróć do logowania
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const s = useSubmit();
  const mismatch = touched && confirm !== password;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (confirm !== password) return;
    s.run(async () => {
      await api(`/auth/password-reset/${encodeURIComponent(token)}`, { body: { password } });
      router.replace('/login?reset=1');
    });
  };
  return (
    <form onSubmit={submit} noValidate>
      <H>Ustaw nowe hasło</H>
      {s.error && !Object.keys(s.error.fieldErrors).length ? (
        <Alert>
          {s.error.message}.{' '}
          {s.error.status === 404 ? (
            <Link href="/reset-password" className="underline">
              Wyślij nowy link
            </Link>
          ) : null}
        </Alert>
      ) : null}
      <PasswordPair
        password={password}
        setPassword={setPassword}
        confirm={confirm}
        setConfirm={setConfirm}
        error={s.error?.fieldErrors.password}
        mismatch={mismatch}
      />
      <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
        Zapisz hasło
      </Button>
    </form>
  );
}
