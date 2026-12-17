'use client';

import {
  type CreatedUserDto,
  type InvitationDto,
  ROLE_LABELS,
  ROLES,
  type Role,
  type UserDto,
  type UsersSettingsDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useCreateIntent } from '@/components/create-menu';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import {
  Alert,
  Avatar,
  Button,
  Callout,
  ConfirmDialog,
  CopyButton,
  DialogSection,
  Field,
  Input,
  Lozenge,
  Modal,
  PageHeader,
  RadioCards,
  Spinner,
} from '@/components/ui';
import { ApiError, api } from '@/lib/api';

const fmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });
const rel = new Intl.RelativeTimeFormat('pl-PL', { numeric: 'auto' });
function ago(iso: string | null): string {
  if (!iso) return 'nigdy';
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (Math.abs(min) < 60) return rel.format(min, 'minute');
  if (Math.abs(min) < 60 * 24) return rel.format(Math.round(min / 60), 'hour');
  return rel.format(Math.round(min / 1440), 'day');
}
const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';

function useToast() {
  const [msg, setMsg] = useState<{ text: string; tone: 'green' | 'red' } | null>(null);
  const show = (text: string, tone: 'green' | 'red' = 'green') => {
    setMsg({ text, tone });
    window.setTimeout(() => setMsg(null), 3500);
  };
  return { msg, show };
}

const ROLE_INFO: Record<Role, { description: string; can: string[] }> = {
  viewer: {
    description: 'Przegląda projekty, zadania i notatki. Nic nie zmienia.',
    can: ['Czytanie wszystkiego, co widzi zespół', 'Powiadomienia i wyszukiwanie'],
  },
  member: {
    description: 'Pracuje w projektach: tworzy i zmienia zadania, notatki i komentarze.',
    can: [
      'Wszystko, co Viewer',
      'Tworzenie projektów, zadań i notatek',
      'Akceptacja propozycji agentów jako lider',
    ],
  },
  admin: {
    description: 'Pełny dostęp, także do użytkowników, agentów i kluczy API.',
    can: ['Wszystko, co Member', 'Zapraszanie i blokowanie osób', 'Agenci, klucze API i webhooki'],
  },
};
const INVITE_HOURS = 72;

function InviteDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (e: string) => void;
}) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserDto[]>('/users'), enabled: open });
  const invitations = useQuery({
    queryKey: ['invitations'],
    queryFn: () => api<InvitationDto[]>('/invitations'),
    enabled: open,
  });
  const m = useMutation({
    mutationFn: () => api<InvitationDto>('/invitations', { body: { email, role } }),
    onSuccess: (inv) => {
      qc.invalidateQueries({ queryKey: ['invitations'] });
      onDone(inv.email);
      setEmail('');
      setRole('member');
      onOpenChange(false);
    },
  });
  const err = m.error instanceof ApiError ? m.error : null;
  const norm = email.trim().toLowerCase();
  const existing = norm ? users.data?.find((u) => u.email.toLowerCase() === norm) : undefined;
  const pending = norm
    ? invitations.data?.find((i) => i.status === 'pending' && i.email.toLowerCase() === norm)
    : undefined;
  const expires = new Date(Date.now() + INVITE_HOURS * 3_600_000);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) m.reset();
        onOpenChange(o);
      }}
      size="lg"
      icon={Icons.mail}
      title="Zaproś użytkownika"
      description="Osoba dostanie e-mail z linkiem. Po ustawieniu hasła konto będzie od razu aktywne z wybraną rolą."
      footerNote={`Link ważny ${INVITE_HOURS} h, do ${fmt.format(expires)}`}
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="invite-form" busy={m.isPending} disabled={!!existing}>
            {Icons.mail} {pending ? 'Wyślij nowe zaproszenie' : 'Wyślij zaproszenie'}
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={submit} noValidate>
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <DialogSection title="Kogo zapraszasz">
          <Field label="E-mail *" error={err?.fieldErrors.email}>
            {(id, d) => (
              <Input
                id={id}
                type="email"
                autoComplete="off"
                required
                autoFocus
                placeholder="imie@firma.pl"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={!!err?.fieldErrors.email}
                aria-describedby={d}
              />
            )}
          </Field>
          {existing ? (
            <Callout tone="amber" title={`${existing.name} ma już konto`}>
              Rola: {ROLE_LABELS[existing.role]}
              {existing.status === 'disabled' ? ', konto zablokowane' : ''}. Zmień ją w tabeli użytkowników
              zamiast wysyłać zaproszenie.
            </Callout>
          ) : pending ? (
            <Callout tone="blue" title="Na ten adres czeka już zaproszenie">
              Wysłane {ago(pending.createdAt)} z rolą {ROLE_LABELS[pending.role]}. Nowe zaproszenie unieważni
              poprzedni link.
            </Callout>
          ) : null}
        </DialogSection>
        <DialogSection title="Rola" description="Rolę możesz później zmienić w tabeli użytkowników.">
          <RadioCards
            legend="Rola"
            hideLegend
            columns={3}
            value={role}
            onChange={setRole}
            options={ROLES.map((r) => ({
              value: r,
              label: ROLE_LABELS[r],
              badge: r === 'member' ? <Lozenge tone="blue">Zalecana</Lozenge> : null,
              description: ROLE_INFO[r].description,
            }))}
          />
          <div className="rounded-lg border border-line bg-side px-3.5 py-3">
            <p className="mb-1.5 text-xs font-semibold text-sub">Rola {ROLE_LABELS[role]} może:</p>
            <ul className="grid gap-1 text-[13px]">
              {ROLE_INFO[role].can.map((c) => (
                <li key={c} className="flex items-start gap-2">
                  <span className="mt-0.5 text-green">{Icons.check}</span>
                  {c}
                </li>
              ))}
            </ul>
          </div>
        </DialogSection>
      </form>
    </Modal>
  );
}

/** Konto bez zaproszenia: administrator przekazuje hasło tymczasowe; przy logowaniu użytkownik ustawi własne i TOTP. */
function CreateUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [created, setCreated] = useState<CreatedUserDto | null>(null);
  const m = useMutation({
    mutationFn: () => api<CreatedUserDto>('/users', { body: { email, name, role } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['invitations'] });
      setCreated(r);
    },
  });
  const err = m.error instanceof ApiError ? m.error : null;
  const close = () => {
    onOpenChange(false);
    // Hasło znika z pamięci po zamknięciu okna.
    window.setTimeout(() => {
      setCreated(null);
      setEmail('');
      setName('');
      setRole('member');
      m.reset();
    }, 200);
  };
  const login = typeof window === 'undefined' ? '/login' : `${window.location.origin}/login`;
  const message = created
    ? `Konto w Agents Project\nAdres: ${login}\nE-mail: ${created.user.email}\nHasło tymczasowe: ${created.password}\n\nPrzy pierwszym logowaniu ustawisz własne hasło i włączysz weryfikację dwuetapową (aplikacja uwierzytelniająca w telefonie).`
    : '';
  return (
    <Modal
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      size="lg"
      icon={Icons.users}
      tone={created ? 'green' : 'blue'}
      title={created ? `Konto utworzone: ${created.user.name}` : 'Utwórz konto'}
      description={
        created
          ? 'Przekaż hasło tymczasowe osobiście lub bezpiecznym kanałem. Nie pokażemy go ponownie.'
          : 'Bez e-maila z zaproszeniem. Dostaniesz losowe hasło tymczasowe do przekazania tej osobie.'
      }
      footerNote={
        created ? 'Hasło zniknie po zamknięciu okna' : 'Przy pierwszym logowaniu: własne hasło i TOTP'
      }
      footer={
        created ? (
          <Button variant="primary" onClick={close}>
            Gotowe
          </Button>
        ) : (
          <>
            <Button variant="subtle" onClick={close}>
              Anuluj
            </Button>
            <Button variant="primary" type="submit" form="create-user-form" busy={m.isPending}>
              Utwórz konto
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div>
          <DialogSection title="Hasło tymczasowe">
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-side px-3.5 py-3">
              <code className="min-w-0 flex-1 font-mono text-lg tracking-wide select-all">
                {created.password}
              </code>
              <CopyButton text={created.password} label="Kopiuj hasło" />
            </div>
            <ul className="grid gap-1.5 text-[13px]">
              <li className="flex items-start gap-2">
                <span className="mt-0.5 text-green">{Icons.check}</span>
                {created.user.email} loguje się tym hasłem na stronie logowania.
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 text-green">{Icons.check}</span>
                Najpierw ustawia własne hasło, potem łączy aplikację uwierzytelniającą i zapisuje kody
                zapasowe.
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 text-green">{Icons.check}</span>
                Do tego czasu konto nie ma dostępu do projektów, zadań ani notatek.
              </li>
            </ul>
          </DialogSection>
          <DialogSection
            title="Wiadomość do przekazania"
            description="Gotowy tekst z adresem, e-mailem i hasłem."
          >
            <pre className="mb-3 rounded-lg bg-soft p-3 text-[13px] whitespace-pre-wrap">{message}</pre>
            <CopyButton text={message} label="Kopiuj wiadomość" />
          </DialogSection>
        </div>
      ) : (
        <form
          id="create-user-form"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
          noValidate
        >
          {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
          <DialogSection title="Osoba">
            <div className="grid gap-x-4 sm:grid-cols-2">
              <Field label="Imię i nazwisko *" error={err?.fieldErrors.name}>
                {(id, d) => (
                  <Input
                    id={id}
                    autoComplete="off"
                    required
                    autoFocus
                    placeholder="Anna Nowak"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-invalid={!!err?.fieldErrors.name}
                    aria-describedby={d}
                  />
                )}
              </Field>
              <Field label="E-mail *" error={err?.fieldErrors.email}>
                {(id, d) => (
                  <Input
                    id={id}
                    type="email"
                    autoComplete="off"
                    required
                    placeholder="imie@firma.pl"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={!!err?.fieldErrors.email}
                    aria-describedby={d}
                  />
                )}
              </Field>
            </div>
          </DialogSection>
          <DialogSection title="Rola" description="Rolę możesz później zmienić w tabeli użytkowników.">
            <RadioCards
              legend="Rola"
              hideLegend
              columns={3}
              value={role}
              onChange={setRole}
              options={ROLES.map((r) => ({
                value: r,
                label: ROLE_LABELS[r],
                badge: r === 'member' ? <Lozenge tone="blue">Zalecana</Lozenge> : null,
                description: ROLE_INFO[r].description,
              }))}
            />
          </DialogSection>
        </form>
      )}
    </Modal>
  );
}

/** Stan weryfikacji dwuetapowej w tabeli użytkowników. */
function TwoFactor({ u }: { u: UserDto }) {
  if (u.demo) return <Lozenge tone="blue">Konto pokazowe</Lozenge>;
  if (u.mustChangePassword) return <Lozenge tone="amber">Hasło tymczasowe</Lozenge>;
  return u.totpEnabled ? (
    <Lozenge tone="green">Włączona</Lozenge>
  ) : (
    <Lozenge tone="amber">Do konfiguracji</Lozenge>
  );
}

export function UsersAdmin({ meId }: { meId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [resetFor, setResetFor] = useState<UserDto | null>(null);
  useCreateIntent('invite', () => setInviteOpen(true));
  useCreateIntent('user', () => setCreateOpen(true));
  const resetTotp = useMutation({
    mutationFn: (id: string) => api<void>(`/users/${id}/reset-totp`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      toast.show(`Zresetowano weryfikację dwuetapową: ${resetFor?.name ?? ''}`);
      setResetFor(null);
    },
  });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserDto[]>('/users') });
  const settings = useQuery({
    queryKey: ['users', 'settings'],
    queryFn: () => api<UsersSettingsDto>('/users/settings'),
  });
  const invitations = useQuery({
    queryKey: ['invitations'],
    queryFn: () => api<InvitationDto[]>('/invitations'),
  });

  const onError = (e: Error) => toast.show(e.message, 'red');
  const update = useMutation({
    mutationFn: (v: { id: string; role?: Role; status?: 'active' | 'disabled'; demo?: boolean }) =>
      api<UserDto>(`/users/${v.id}`, {
        method: 'PATCH',
        body: { role: v.role, status: v.status, demo: v.demo },
      }),
    onSuccess: (u) => {
      qc.invalidateQueries({ queryKey: ['users'] });
      toast.show(`Zapisano zmiany: ${u.name}`);
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: ['users'] });
      onError(e);
    },
  });
  const invAction = useMutation({
    mutationFn: (v: { id: string; action: 'resend' | 'revoke'; email: string }) =>
      api(`/invitations/${v.id}/${v.action}`, { method: 'POST' }),
    onSuccess: (_, v) => {
      qc.invalidateQueries({ queryKey: ['invitations'] });
      toast.show(
        v.action === 'resend' ? `Wysłano ponownie do ${v.email}` : `Odwołano zaproszenie dla ${v.email}`,
      );
    },
    onError,
  });

  return (
    <>
      <PageHeader
        crumb="Administracja"
        title="Użytkownicy"
        actions={
          <>
            <Button onClick={() => setCreateOpen(true)}>Utwórz konto</Button>
            <Button variant="primary" onClick={() => setInviteOpen(true)}>
              Zaproś użytkownika
            </Button>
          </>
        }
      />
      {toast.msg ? <Alert tone={toast.msg.tone}>{toast.msg.text}</Alert> : null}
      {users.error ? <Alert>{users.error.message}</Alert> : null}

      <div className="overflow-x-auto">
        <table className="ap-stack w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Osoba</th>
              <th className={th}>Rola</th>
              <th className={th}>Status</th>
              <th className={th}>Weryfikacja 2FA</th>
              <th className={th}>Ostatnie logowanie</th>
              <th className={th}>
                <span className="sr-only">Akcje</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.isPending ? (
              <tr>
                <td className={`${td} py-8 text-center text-sub`} colSpan={6}>
                  <Spinner /> Ładowanie…
                </td>
              </tr>
            ) : null}
            {users.data?.map((u) => (
              <tr key={u.id} className="hover:bg-soft">
                <td className={td}>
                  <div className="flex items-center gap-2.5">
                    <Avatar name={u.name} color={u.avatarColor} size={28} />
                    <div className="min-w-0">
                      <div className="font-semibold">
                        {u.name}
                        {u.id === meId ? <span className="font-normal text-sub"> (Ty)</span> : null}
                      </div>
                      <div className="truncate text-xs text-sub">{u.email}</div>
                    </div>
                  </div>
                </td>
                <td data-label="Rola" className={td}>
                  <Picker
                    variant="inline"
                    aria-label={`Rola: ${u.name}`}
                    className="w-auto bg-soft px-2"
                    value={u.role}
                    disabled={update.isPending}
                    onChange={(role: Role) => update.mutate({ id: u.id, role })}
                    options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
                  />
                </td>
                <td data-label="Status" className={td}>
                  {u.status === 'active' ? (
                    <Lozenge tone="green">Aktywny</Lozenge>
                  ) : (
                    <Lozenge tone="red">Zablokowany</Lozenge>
                  )}
                </td>
                <td data-label="Weryfikacja 2FA" className={td}>
                  <TwoFactor u={u} />
                </td>
                <td
                  data-label="Ostatnie logowanie"
                  className={`${td} whitespace-nowrap`}
                  title={u.lastLoginAt ? fmt.format(new Date(u.lastLoginAt)) : undefined}
                >
                  {ago(u.lastLoginAt)}
                </td>
                <td className={`${td} text-right whitespace-nowrap`}>
                  {u.id !== meId && u.totpEnabled ? (
                    <Button variant="subtle" onClick={() => setResetFor(u)}>
                      Resetuj 2FA
                    </Button>
                  ) : null}
                  {/* Konto pokazowe (ADR-026): logowanie bez TOTP, tylko na instancji demo i nie dla administratora. */}
                  {u.id !== meId && u.role !== 'admin' && (u.demo || settings.data?.demoAccounts) ? (
                    <Button
                      variant="subtle"
                      disabled={update.isPending}
                      title={
                        u.demo
                          ? 'Przywróć wymaganie weryfikacji dwuetapowej'
                          : 'Logowanie bez weryfikacji dwuetapowej, bez zmiany hasła (np. dla recenzji App Store)'
                      }
                      onClick={() => update.mutate({ id: u.id, demo: !u.demo })}
                    >
                      {u.demo ? 'Zwykłe konto' : 'Konto pokazowe'}
                    </Button>
                  ) : null}
                  {u.id !== meId ? (
                    <Button
                      variant="subtle"
                      disabled={update.isPending}
                      onClick={() =>
                        update.mutate({ id: u.id, status: u.status === 'active' ? 'disabled' : 'active' })
                      }
                    >
                      {u.status === 'active' ? 'Zablokuj' : 'Odblokuj'}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="mt-8 mb-2 text-base font-semibold">Oczekujące zaproszenia</h2>
      {invitations.data?.length === 0 ? (
        <p className="text-sub">Brak oczekujących zaproszeń.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="ap-stack w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>E-mail</th>
                <th className={th}>Rola</th>
                <th className={th}>Status</th>
                <th className={th}>Zaprosił(a)</th>
                <th className={th}>Ważne do</th>
                <th className={th}>
                  <span className="sr-only">Akcje</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {invitations.data?.map((i) => (
                <tr key={i.id} className="hover:bg-soft">
                  <td className={td}>{i.email}</td>
                  <td data-label="Rola" className={td}>
                    {ROLE_LABELS[i.role]}
                  </td>
                  <td data-label="Status" className={td}>
                    {i.status === 'pending' ? (
                      <Lozenge tone="amber">Zaproszony</Lozenge>
                    ) : (
                      <Lozenge>Wygasło</Lozenge>
                    )}
                  </td>
                  <td data-label="Zaprosił(a)" className={td}>
                    {i.invitedBy ?? '—'}
                  </td>
                  <td data-label="Ważne do" className={`${td} whitespace-nowrap`}>
                    {fmt.format(new Date(i.expiresAt))}
                  </td>
                  <td className={`${td} text-right whitespace-nowrap`}>
                    <Button
                      variant="subtle"
                      disabled={invAction.isPending}
                      onClick={() => invAction.mutate({ id: i.id, action: 'resend', email: i.email })}
                    >
                      Wyślij ponownie
                    </Button>
                    <Button
                      variant="subtle"
                      disabled={invAction.isPending}
                      onClick={() => invAction.mutate({ id: i.id, action: 'revoke', email: i.email })}
                    >
                      Odwołaj
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onDone={(e) => toast.show(`Zaproszenie wysłane do ${e}`)}
      />
      <CreateUserDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ConfirmDialog
        open={!!resetFor}
        onOpenChange={(o) => {
          if (!o) {
            setResetFor(null);
            resetTotp.reset();
          }
        }}
        icon={Icons.lock}
        tone="amber"
        title={`Zresetować weryfikację dwuetapową: ${resetFor?.name ?? ''}?`}
        description="Na przykład po zgubieniu telefonu i kodów zapasowych."
        confirmLabel="Resetuj 2FA"
        busy={resetTotp.isPending}
        error={resetTotp.error?.message}
        onConfirm={() => resetFor && resetTotp.mutate(resetFor.id)}
      >
        <ul className="grid gap-1.5 text-[13px]">
          <li>• Sekret aplikacji i kody zapasowe przestaną działać.</li>
          <li>• Wszystkie sesje tej osoby zostaną zakończone.</li>
          <li>• Po zalogowaniu hasłem połączy aplikację od nowa, zanim zobaczy dane.</li>
          <li>• Upewnij się, że prośba naprawdę pochodzi od tej osoby.</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}
