'use client';

import { type InvitationDto, ROLE_LABELS, ROLES, type Role, type UserDto } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import {
  Alert,
  Avatar,
  Button,
  Field,
  Input,
  Lozenge,
  Modal,
  PageHeader,
  Select,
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
      title="Zaproś użytkownika"
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="invite-form" busy={m.isPending}>
            Wyślij zaproszenie
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={submit} noValidate>
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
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
        <Field label="Rola" hint="Admin zarządza użytkownikami i agentami. Viewer tylko przegląda.">
          {(id, d) => (
            <Select
              id={id}
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              aria-describedby={d}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="text-[13px] text-sub">Link w wiadomości jest ważny 72 godziny.</p>
      </form>
    </Modal>
  );
}

export function UsersAdmin({ meId }: { meId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [inviteOpen, setInviteOpen] = useState(false);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserDto[]>('/users') });
  const invitations = useQuery({
    queryKey: ['invitations'],
    queryFn: () => api<InvitationDto[]>('/invitations'),
  });

  const onError = (e: Error) => toast.show(e.message, 'red');
  const update = useMutation({
    mutationFn: (v: { id: string; role?: Role; status?: 'active' | 'disabled' }) =>
      api<UserDto>(`/users/${v.id}`, { method: 'PATCH', body: { role: v.role, status: v.status } }),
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
          <Button variant="primary" onClick={() => setInviteOpen(true)}>
            Zaproś użytkownika
          </Button>
        }
      />
      {toast.msg ? <Alert tone={toast.msg.tone}>{toast.msg.text}</Alert> : null}
      {users.error ? <Alert>{users.error.message}</Alert> : null}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>Osoba</th>
              <th className={th}>Rola</th>
              <th className={th}>Status</th>
              <th className={th}>Ostatnie logowanie</th>
              <th className={th}>
                <span className="sr-only">Akcje</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.isPending ? (
              <tr>
                <td className={`${td} py-8 text-center text-sub`} colSpan={5}>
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
                <td className={td}>
                  <select
                    aria-label={`Rola: ${u.name}`}
                    className="h-8 cursor-pointer rounded-[3px] bg-soft px-2 hover:bg-hover"
                    value={u.role}
                    disabled={update.isPending}
                    onChange={(e) => update.mutate({ id: u.id, role: e.target.value as Role })}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className={td}>
                  {u.status === 'active' ? (
                    <Lozenge tone="green">Aktywny</Lozenge>
                  ) : (
                    <Lozenge tone="red">Zablokowany</Lozenge>
                  )}
                </td>
                <td
                  className={`${td} whitespace-nowrap`}
                  title={u.lastLoginAt ? fmt.format(new Date(u.lastLoginAt)) : undefined}
                >
                  {ago(u.lastLoginAt)}
                </td>
                <td className={`${td} text-right`}>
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
          <table className="w-full border-collapse">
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
                  <td className={td}>{ROLE_LABELS[i.role]}</td>
                  <td className={td}>
                    {i.status === 'pending' ? (
                      <Lozenge tone="amber">Zaproszony</Lozenge>
                    ) : (
                      <Lozenge>Wygasło</Lozenge>
                    )}
                  </td>
                  <td className={td}>{i.invitedBy ?? '—'}</td>
                  <td className={`${td} whitespace-nowrap`}>{fmt.format(new Date(i.expiresAt))}</td>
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
    </>
  );
}
