'use client';

import {
  type InvitationPreviewDto,
  type LoginResultDto,
  normalizeTotpCode,
  PASSWORD_MIN,
  ROLE_LABELS,
} from '@ap/shared';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api, safeNext } from '@/lib/api';
import { Alert, Button, Field, Input, Spinner } from './ui';

export function useSubmit() {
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

export const H = ({ children }: { children: React.ReactNode }) => (
  <h1 className="mb-5 text-center text-base font-semibold">{children}</h1>
);

export function PasswordPair({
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
  const [step, setStep] = useState<'password' | 'totp'>('password');
  const s = useSubmit();
  const done = () => {
    router.replace(safeNext(params.get('next')));
    router.refresh();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      const r = await api<LoginResultDto>('/auth/login', { body: { email, password } });
      if (r.status === 'totp_required') {
        setPassword('');
        setStep('totp');
      } else done();
    });
  };
  if (step === 'totp')
    return (
      <TotpLoginStep
        onDone={done}
        onRestart={(msg) => {
          setStep('password');
          s.setError(msg ? new ApiError(401, msg) : null);
        }}
      />
    );
  return (
    <form onSubmit={submit} noValidate>
      <H>Zaloguj się, aby kontynuować</H>
      {params.get('reset') === '1' ? (
        <Alert tone="green">Hasło zmienione. Zaloguj się nowym hasłem.</Alert>
      ) : null}
      {params.get('usunieto') === '1' ? <Alert tone="green">Konto zostało usunięte.</Alert> : null}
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
      <p className="mt-5 text-center text-xs leading-relaxed text-sub">
        Konto zakłada administrator albo wysyła zaproszenie.
        <br />
        Nie pamiętasz hasła? Zmienić je może tylko administrator.
      </p>
    </form>
  );
}

/** Drugi krok logowania: 6 cyfr z aplikacji albo jednorazowy kod zapasowy. */
function TotpLoginStep({ onDone, onRestart }: { onDone: () => void; onRestart: (msg?: string) => void }) {
  const [mode, setMode] = useState<'code' | 'recovery'>('code');
  const [value, setValue] = useState('');
  const s = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    s.run(async () => {
      try {
        await api('/auth/login/totp', {
          body: mode === 'code' ? { code: normalizeTotpCode(value) } : { recoveryCode: value },
        });
        onDone();
      } catch (err) {
        // Bilet wygasł albo wyczerpano próby: wracamy do hasła z komunikatem.
        if (err instanceof ApiError && err.status === 401 && /ponownie/.test(err.message))
          return onRestart(err.message);
        // Nie czyścimy pola: po skasowaniu zostawał placeholder „123 456", wyglądał jak wpisany
        // kod, a kolejne „Zweryfikuj" wysyłało pustą wartość i wracało z „Kod ma 6 cyfr".
        throw err;
      }
    });
  };
  const err = s.error?.fieldErrors.code ?? s.error?.fieldErrors.recoveryCode ?? s.error?.message;
  return (
    <form onSubmit={submit} noValidate>
      <H>Weryfikacja dwuetapowa</H>
      <p className="-mt-2 mb-5 text-center text-[13px] text-sub">
        {mode === 'code'
          ? 'Wpisz 6-cyfrowy kod z aplikacji uwierzytelniającej.'
          : 'Wpisz jeden z kodów zapasowych. Każdy działa tylko raz.'}
      </p>
      <Field label={mode === 'code' ? 'Kod z aplikacji' : 'Kod zapasowy'} error={err}>
        {(id, d) => (
          <Input
            key={mode}
            id={id}
            autoFocus
            required
            inputMode={mode === 'code' ? 'numeric' : 'text'}
            autoComplete={mode === 'code' ? 'one-time-code' : 'off'}
            placeholder={mode === 'code' ? '6 cyfr' : 'abcde-fgh23'}
            maxLength={mode === 'code' ? 7 : 11}
            value={value}
            onChange={(e) => {
              const v = e.target.value;
              setValue(v);
              // Sześć cyfr z autouzupełnienia: wysyłamy od razu. Kod bywa „123 456", „123‑456"
              // albo z cyframi pełnej szerokości, więc liczymy po normalizacji, nie po samych spacjach.
              if (mode === 'code' && normalizeTotpCode(v).length === 6 && !s.busy)
                (e.target.form as HTMLFormElement | null)?.requestSubmit();
            }}
            aria-invalid={!!err}
            aria-describedby={d}
            className="text-center font-mono text-lg tracking-[0.3em]"
          />
        )}
      </Field>
      <Button variant="primary" type="submit" className="h-10 w-full" busy={s.busy}>
        Zweryfikuj
      </Button>
      <div className="mt-5 flex items-center justify-between text-[13px]">
        <button
          type="button"
          className="cursor-pointer text-blue hover:underline"
          onClick={() => {
            setMode(mode === 'code' ? 'recovery' : 'code');
            setValue('');
            s.setError(null);
          }}
        >
          {mode === 'code' ? 'Użyj kodu zapasowego' : 'Użyj kodu z aplikacji'}
        </button>
        <button type="button" className="cursor-pointer text-sub hover:text-ink" onClick={() => onRestart()}>
          Wróć
        </button>
      </div>
      <p className="mt-4 text-center text-xs text-sub">
        Nie masz telefonu ani kodów? Administrator może zresetować weryfikację dwuetapową.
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
