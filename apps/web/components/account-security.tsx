'use client';

import { PASSWORD_MIN } from '@ap/shared';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { Alert, Button, Field, Input, Modal } from './ui';

/** Zmiana hasła (wymaga obecnego) i wylogowanie ze wszystkich urządzeń. */
export function AccountSecurityModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [done, setDone] = useState(false);
  const change = useMutation({
    mutationFn: () => api<void>('/auth/password', { body: { currentPassword: current, newPassword: next } }),
    onSuccess: () => {
      setCurrent('');
      setNext('');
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
  const close = () => {
    change.reset();
    setDone(false);
    setCurrent('');
    setNext('');
    onClose();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setDone(false);
    change.mutate();
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Hasło i sesje"
      footer={
        <>
          <Button variant="subtle" onClick={close}>
            Zamknij
          </Button>
          <Button variant="primary" type="submit" form="change-password" busy={change.isPending}>
            Zmień hasło
          </Button>
        </>
      }
    >
      <form id="change-password" onSubmit={submit} noValidate>
        {done ? (
          <p role="status" className="mb-4 rounded-[3px] bg-greenbg px-3 py-2 text-sm">
            Hasło zostało zmienione. Inne urządzenia zostały wylogowane.
          </p>
        ) : null}
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <Field label="Obecne hasło" error={err?.fieldErrors.currentPassword}>
          {(id, d) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              aria-invalid={!!err?.fieldErrors.currentPassword}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field
          label="Nowe hasło"
          error={err?.fieldErrors.newPassword}
          hint={`Co najmniej ${PASSWORD_MIN} znaków, nie z listy popularnych haseł.`}
        >
          {(id, d) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              aria-invalid={!!err?.fieldErrors.newPassword}
              aria-describedby={d}
            />
          )}
        </Field>
      </form>
      <div className="mt-2 border-t border-line pt-4">
        <h3 className="mb-1 text-sm font-semibold">Sesje</h3>
        <p className="mb-3 text-sm text-sub">
          Sesja wygasa po 14 dniach bez aktywności i najpóźniej 30 dni po zalogowaniu.
        </p>
        {logoutAll.error instanceof ApiError ? <Alert>{logoutAll.error.message}</Alert> : null}
        <Button onClick={() => logoutAll.mutate()} busy={logoutAll.isPending}>
          Wyloguj ze wszystkich urządzeń
        </Button>
      </div>
    </Modal>
  );
}
