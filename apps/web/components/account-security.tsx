'use client';

import {
  isWeakPassword,
  type MeDto,
  normalizeTotpCode,
  PASSWORD_MIN,
  type RecoveryCodesDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { Icons } from './icons';
import { RecoveryCodes } from './totp';
import {
  Alert,
  Button,
  Callout,
  ConfirmDialog,
  cx,
  DialogSection,
  Field,
  Input,
  Modal,
  SummaryList,
} from './ui';

/** Ocena hasła dla wskaźnika: tylko podpowiedź, o przyjęciu decyduje API. */
function strength(pw: string): 0 | 1 | 2 | 3 {
  if (pw.length < PASSWORD_MIN || isWeakPassword(pw)) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 20 || (pw.length >= 16 && kinds >= 3)) return 3;
  return kinds >= 3 || pw.length >= 16 ? 2 : 1;
}
const LEVELS = [
  { label: 'Za słabe', bar: 'bg-red', text: 'text-red' },
  { label: 'Wystarczające', bar: 'bg-amber', text: 'text-amber' },
  { label: 'Dobre', bar: 'bg-green', text: 'text-green' },
  { label: 'Bardzo dobre', bar: 'bg-green', text: 'text-green' },
] as const;

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  invalid,
  describedBy,
  autoFocus,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  invalid?: boolean;
  describedBy?: string;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className="pr-10"
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Ukryj hasło' : 'Pokaż hasło'}
        aria-pressed={show}
        className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-sub hover:bg-hover hover:text-ink"
      >
        {show ? Icons.eyeOff : Icons.eye}
      </button>
    </div>
  );
}

function Rule({ ok, children }: { ok: boolean; children: string }) {
  return (
    <li className={cx('flex items-center gap-2', ok ? 'text-green' : 'text-sub')}>
      <span
        className={cx(
          'grid size-4 place-items-center rounded-full [&_svg]:size-3',
          ok ? 'bg-greenbg' : 'border border-line',
        )}
      >
        {ok ? Icons.check : null}
      </span>
      <span className={ok ? 'text-ink' : undefined}>{children}</span>
      <span className="sr-only">{ok ? ': spełnione' : ': niespełnione'}</span>
    </li>
  );
}

/** Zmiana hasła (wymaga obecnego) i wylogowanie ze wszystkich urządzeń. */
/** Weryfikacja dwuetapowa: stan, liczba kodów zapasowych i wydanie nowych (z aktualnym kodem z aplikacji). */
function TotpSection() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me', 'security'], queryFn: () => api<MeDto>('/auth/me') });
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const regen = useMutation({
    mutationFn: () =>
      api<RecoveryCodesDto>('/auth/totp/recovery-codes', { body: { code: normalizeTotpCode(code) } }),
    onSuccess: (r) => {
      setCodes(r.codes);
      setCode('');
      qc.invalidateQueries({ queryKey: ['me', 'security'] });
    },
  });
  const left = me.data?.recoveryCodesLeft ?? 0;
  const err =
    regen.error instanceof ApiError ? (regen.error.fieldErrors.code ?? regen.error.message) : undefined;
  return (
    <DialogSection
      title="Weryfikacja dwuetapowa"
      description="Przy logowaniu podajesz kod z aplikacji uwierzytelniającej. Wymagana dla wszystkich kont."
    >
      <div className="mb-4 rounded-lg border border-line px-3.5 py-3">
        <SummaryList
          items={[
            ['Stan', me.data?.totpEnabled ? 'włączona (aplikacja TOTP)' : '—'],
            ['Kody zapasowe', me.data ? `${left} z 10 niewykorzystanych` : '—'],
            ['Nowy telefon', 'poproś administratora o reset weryfikacji'],
          ]}
        />
      </div>
      {codes ? (
        <RecoveryCodes codes={codes} confirmLabel="Zapisałem, ukryj kody" onConfirm={() => setCodes(null)} />
      ) : (
        <form
          className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-side px-3.5 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            regen.mutate();
          }}
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Nowe kody zapasowe</p>
            <p className="mb-2 text-xs text-sub">
              {left <= 3
                ? 'Zostało niewiele kodów. Wygeneruj nowe, poprzednie przestaną działać.'
                : 'Poprzednie kody przestaną działać. Potwierdź kodem z aplikacji.'}
            </p>
            <Field label="Kod z aplikacji" error={err}>
              {(id, d) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123 456"
                  maxLength={7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  aria-invalid={!!err}
                  aria-describedby={d}
                  className="h-9 max-w-40 font-mono tracking-[0.2em]"
                />
              )}
            </Field>
          </div>
          <Button
            type="submit"
            busy={regen.isPending}
            disabled={normalizeTotpCode(code).length !== 6}
            className="mb-4"
          >
            Wygeneruj kody
          </Button>
        </form>
      )}
    </DialogSection>
  );
}

/**
 * Usunięcie własnego konta (ADR-027): hasło i kod z aplikacji (albo kod zapasowy). Konto zostaje zanonimizowane,
 * treści zostają podpisane „Usunięty użytkownik”.
 */
function DeleteAccountDialog({
  open,
  onOpenChange,
  me,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  me?: MeDto;
}) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const needsCode = !!me?.totpEnabled && !me?.demo;
  const remove = useMutation({
    mutationFn: () =>
      api<void>('/auth/account/delete', {
        body: {
          password,
          ...(needsCode
            ? useRecovery
              ? { recoveryCode: code.trim() }
              : { code: normalizeTotpCode(code) }
            : {}),
        },
      }),
    onSuccess: () => {
      router.replace('/login?usunieto=1');
      router.refresh();
    },
  });
  const err = remove.error instanceof ApiError ? remove.error : null;
  const fieldErr = (k: string) => err?.fieldErrors[k];
  const general = err && !Object.keys(err.fieldErrors).length ? err.message : null;
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      remove.reset();
      setPassword('');
      setCode('');
      setUseRecovery(false);
    }
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={close}
      icon={Icons.trash}
      title="Usunąć konto?"
      description="Konto zostanie usunięte na stałe. Tego nie da się cofnąć."
      confirmLabel="Usuń konto"
      irreversible
      busy={remove.isPending}
      error={general}
      onConfirm={() => {
        if (password && (!needsCode || code)) remove.mutate();
      }}
    >
      <ul className="mb-4 grid gap-1.5 text-[13px]">
        <li>• Znikną Twój e-mail, nazwa, hasło, weryfikacja dwuetapowa, powiadomienia i zapisane filtry.</li>
        <li>• Zostaniesz wylogowany ze wszystkich przeglądarek i urządzeń.</li>
        <li>• Zadania, komentarze i notatki zostaną w projektach, podpisane „Usunięty użytkownik”.</li>
        <li>
          • Agenci, których jesteś właścicielem, działają dalej; nowego właściciela ustawi administrator.
        </li>
      </ul>
      <Field label="Hasło" error={fieldErr('password')}>
        {(id, d) => (
          <PasswordInput
            id={id}
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            invalid={!!fieldErr('password')}
            describedBy={d}
          />
        )}
      </Field>
      {needsCode ? (
        <Field
          label={useRecovery ? 'Kod zapasowy' : 'Kod z aplikacji uwierzytelniającej'}
          error={fieldErr(useRecovery ? 'recoveryCode' : 'code')}
        >
          {(id, d) => (
            <Input
              id={id}
              inputMode={useRecovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={!!fieldErr(useRecovery ? 'recoveryCode' : 'code')}
              aria-describedby={d}
            />
          )}
        </Field>
      ) : null}
      {needsCode ? (
        <button
          type="button"
          className="text-xs font-semibold text-blue hover:underline"
          onClick={() => {
            setUseRecovery(!useRecovery);
            setCode('');
          }}
        >
          {useRecovery ? 'Użyj kodu z aplikacji' : 'Użyj kodu zapasowego'}
        </button>
      ) : null}
    </ConfirmDialog>
  );
}

export function AccountSecurityModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [done, setDone] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const me = useQuery({ queryKey: ['me', 'security'], queryFn: () => api<MeDto>('/auth/me'), enabled: open });
  // Konto pokazowe (ADR-026) dzielą osoby, którym je udostępniono: hasła i TOTP nie da się zmienić.
  const demo = !!me.data?.demo;
  const change = useMutation({
    mutationFn: () => api<void>('/auth/password', { body: { currentPassword: current, newPassword: next } }),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setRepeat('');
      setDone(true);
    },
  });
  const logoutAll = useMutation({
    mutationFn: () => api<void>('/auth/logout-all', { method: 'POST' }),
    onSuccess: () => {
      router.replace('/login');
      router.refresh();
    },
  });
  const err = change.error instanceof ApiError ? change.error : null;
  const level = strength(next);
  const rules = {
    length: next.length >= PASSWORD_MIN,
    common: next.length > 0 && !isWeakPassword(next),
    differs: next.length > 0 && next !== current,
    match: repeat.length > 0 && repeat === next,
  };
  const ready = !!current && rules.length && rules.common && rules.differs && rules.match;
  const close = () => {
    change.reset();
    setDone(false);
    setCurrent('');
    setNext('');
    setRepeat('');
    onClose();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setDone(false);
    change.mutate();
  };
  return (
    <>
      <Modal
        open={open}
        onOpenChange={(o) => !o && close()}
        size="lg"
        icon={Icons.lock}
        title="Bezpieczeństwo konta"
        description="Hasło, weryfikacja dwuetapowa i sesje na urządzeniach, których już nie używasz."
        footerNote="Zmiana hasła wylogowuje inne urządzenia, ta sesja zostaje"
        footer={
          <>
            <Button variant="subtle" onClick={close}>
              Zamknij
            </Button>
            {demo ? null : (
              <Button
                variant="primary"
                type="submit"
                form="change-password"
                busy={change.isPending}
                disabled={!ready}
              >
                Zmień hasło
              </Button>
            )}
          </>
        }
      >
        {done ? (
          <Callout tone="green" title="Hasło zostało zmienione" live>
            Inne urządzenia zostały wylogowane. Przy następnym logowaniu użyj nowego hasła.
          </Callout>
        ) : null}
        {demo ? (
          <Callout tone="blue" title="Konto pokazowe">
            Logujesz się bez weryfikacji dwuetapowej. Hasła i ustawień weryfikacji nie da się zmienić, bo z
            konta korzysta więcej osób. Ustawia je administrator serwera.
          </Callout>
        ) : (
          <>
            <DialogSection
              title="Zmiana hasła"
              description="Najpierw podaj obecne hasło, żeby potwierdzić, że to Ty."
            >
              <form id="change-password" onSubmit={submit} noValidate>
                {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
                <Field label="Obecne hasło" error={err?.fieldErrors.currentPassword}>
                  {(id, d) => (
                    <PasswordInput
                      id={id}
                      autoComplete="current-password"
                      autoFocus
                      value={current}
                      onChange={setCurrent}
                      invalid={!!err?.fieldErrors.currentPassword}
                      describedBy={d}
                    />
                  )}
                </Field>
                <div className="grid gap-x-4 sm:grid-cols-2">
                  <Field label="Nowe hasło" error={err?.fieldErrors.newPassword}>
                    {(id, d) => (
                      <PasswordInput
                        id={id}
                        autoComplete="new-password"
                        value={next}
                        onChange={setNext}
                        invalid={!!err?.fieldErrors.newPassword}
                        describedBy={d}
                      />
                    )}
                  </Field>
                  <Field
                    label="Powtórz nowe hasło"
                    error={repeat && !rules.match ? 'Hasła się różnią' : undefined}
                  >
                    {(id, d) => (
                      <PasswordInput
                        id={id}
                        autoComplete="new-password"
                        value={repeat}
                        onChange={setRepeat}
                        invalid={!!repeat && !rules.match}
                        describedBy={d}
                      />
                    )}
                  </Field>
                </div>
              </form>
              <div className="rounded-lg border border-line bg-side px-3.5 py-3">
                <div className="mb-2 flex items-center gap-3">
                  <span className="text-xs font-semibold text-sub">Siła hasła</span>
                  <div className="flex flex-1 gap-1" aria-hidden>
                    {[0, 1, 2].map((n) => (
                      <span
                        key={n}
                        className={cx(
                          'h-1.5 flex-1 rounded-full transition-colors',
                          next && n < Math.max(1, level) ? LEVELS[level].bar : 'bg-line',
                        )}
                      />
                    ))}
                  </div>
                  <span className={cx('text-xs font-semibold', next ? LEVELS[level].text : 'text-sub')}>
                    {next ? LEVELS[level].label : '—'}
                  </span>
                </div>
                <ul className="grid gap-1 text-[13px] sm:grid-cols-2" aria-label="Wymagania hasła">
                  <Rule ok={rules.length}>{`Co najmniej ${PASSWORD_MIN} znaków`}</Rule>
                  <Rule ok={rules.common}>Nie z listy popularnych haseł</Rule>
                  <Rule ok={rules.differs}>Inne niż obecne</Rule>
                  <Rule ok={rules.match}>Oba pola są takie same</Rule>
                </ul>
                <p className="mt-2 text-xs text-sub">
                  Dobre hasło to kilka przypadkowych słów, np. z menedżera haseł. Wielkie litery i cyfry
                  pomagają mniej niż długość.
                </p>
              </div>
            </DialogSection>
            <TotpSection />
          </>
        )}
        <DialogSection
          title="Sesje"
          description="Sesja to zalogowana przeglądarka. Wygasa sama według zasad poniżej."
        >
          <div className="mb-4 rounded-lg border border-line px-3.5 py-3">
            <SummaryList
              items={[
                ['Bez aktywności', 'wylogowanie po 14 dniach'],
                ['Najdłużej', '30 dni od zalogowania'],
                ['Po zmianie hasła', 'inne urządzenia wylogowane'],
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red/30 bg-redbg/50 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Wyloguj ze wszystkich urządzeń</p>
              <p className="text-xs text-sub">
                Zakończy wszystkie sesje, także tę. Klucze API agentów działają dalej.
              </p>
            </div>
            <Button variant="danger" onClick={() => setConfirmAll(true)}>
              {Icons.logout} Wyloguj wszędzie
            </Button>
          </div>
        </DialogSection>
        <DialogSection
          title="Usunięcie konta"
          description="Na stałe usuwa Twoje dane osobowe i dostęp. Treści w projektach zostają."
        >
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red/30 bg-redbg/50 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Usuń konto</p>
              <p className="text-xs text-sub">
                Wymaga hasła{me.data?.totpEnabled && !me.data?.demo ? ' i kodu z aplikacji' : ''}. Nie da się
                tego cofnąć.
              </p>
            </div>
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              {Icons.trash} Usuń konto
            </Button>
          </div>
        </DialogSection>
      </Modal>
      <DeleteAccountDialog open={confirmDelete} onOpenChange={setConfirmDelete} me={me.data} />
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={(o) => {
          setConfirmAll(o);
          if (!o) logoutAll.reset();
        }}
        icon={Icons.logout}
        title="Wylogować ze wszystkich urządzeń?"
        description="Wszystkie Twoje sesje zostaną zakończone, także w tej przeglądarce."
        confirmLabel="Wyloguj wszędzie"
        busy={logoutAll.isPending}
        error={logoutAll.error?.message}
        onConfirm={() => logoutAll.mutate()}
      >
        <ul className="grid gap-1.5 text-[13px]">
          <li>• Na każdym urządzeniu trzeba będzie zalogować się ponownie.</li>
          <li>• Niezapisane zmiany w otwartych kartach mogą przepaść.</li>
          <li>• Klucze API agentów i webhooki działają bez zmian.</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}
