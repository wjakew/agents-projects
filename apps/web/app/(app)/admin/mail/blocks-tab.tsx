'use client';

import { MAIL_SUPPRESSION_LABELS, type MailSuppressionDto } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Alert, Button, ConfirmDialog, EmptyState, Input, Lozenge } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { Loading, OVERVIEW, when } from './shared';

const KEY = ['mail-suppressions'];

/** Adresy, na które nie wysyłamy: po twardym zwrocie, zgłoszeniu spamu albo ręcznie. */
export function MailBlocks() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<MailSuppressionDto[]>('/admin/mail/suppressions') });
  const [email, setEmail] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const done = (list: MailSuppressionDto[]) => {
    qc.setQueryData(KEY, list);
    void qc.invalidateQueries({ queryKey: OVERVIEW });
  };
  const add = useMutation({
    mutationFn: () => api<MailSuppressionDto[]>('/admin/mail/suppressions', { body: { email } }),
    onSuccess: (l) => {
      done(l);
      setEmail('');
    },
  });
  const remove = useMutation({
    mutationFn: (e: string) =>
      api<MailSuppressionDto[]>(`/admin/mail/suppressions/${encodeURIComponent(e)}`, { method: 'DELETE' }),
    onSuccess: (l) => {
      done(l);
      setRemoving(null);
    },
  });
  if (!q.data) return <Loading error={q.error} />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };
  const fieldErr = add.error instanceof ApiError ? add.error.fieldErrors.email : undefined;

  return (
    <div className="w-full">
      <p className="mb-3 text-[13px] text-sub">
        Na te adresy nie wysyłamy żadnych wiadomości. Wyjątek: reset hasła po zgłoszeniu spamu, bo osoba sama
        o niego prosi. Adres trafia tu sam, gdy dostawca zgłosi twardy zwrot albo skargę.
      </p>
      {q.data.length ? (
        <div className="mb-4 overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b-2 border-line text-left text-xs text-sub">
                <th className="py-1.5 pr-3 font-semibold">Adres</th>
                <th className="px-3 py-1.5 font-semibold">Powód</th>
                <th className="px-3 py-1.5 font-semibold max-md:hidden">Od</th>
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {q.data.map((s) => (
                <tr key={s.email} className="border-b border-line">
                  <td className="py-2 pr-3 break-all">{s.email}</td>
                  <td className="px-3 py-2">
                    <Lozenge
                      tone={s.reason === 'hard_bounce' ? 'red' : s.reason === 'complaint' ? 'amber' : 'grey'}
                    >
                      {MAIL_SUPPRESSION_LABELS[s.reason]}
                    </Lozenge>
                    {s.detail ? <span className="ml-2 text-sub">{s.detail}</span> : null}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap max-md:hidden">{when(s.createdAt)}</td>
                  <td className="px-3 py-2 text-right">
                    <Button variant="subtle" onClick={() => setRemoving(s.email)}>
                      Zdejmij blokadę
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="Brak zablokowanych adresów">
          Wszystkie adresy przyjmują wiadomości. Możesz zablokować adres ręcznie poniżej.
        </EmptyState>
      )}
      <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
        <div className="w-72 max-w-full">
          <Input
            type="email"
            aria-label="Adres do zablokowania"
            aria-invalid={!!fieldErr}
            placeholder="adres@domena.pl"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {fieldErr ? <p className="mt-1 text-xs text-red">{fieldErr}</p> : null}
        </div>
        <Button type="submit" busy={add.isPending} disabled={!email.trim()} className="mt-1">
          Zablokuj adres
        </Button>
      </form>
      {add.error && !fieldErr ? (
        <div className="mt-2">
          <Alert>{add.error.message}</Alert>
        </div>
      ) : null}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        tone="amber"
        title="Zdjąć blokadę adresu?"
        description={`Na ${removing ?? ''} znowu będą wychodzić wiadomości. Jeśli adres nadal nie istnieje, dostawca zgłosi kolejny zwrot i obniży reputację nadawcy.`}
        confirmLabel="Zdejmij blokadę"
        busy={remove.isPending}
        error={remove.error?.message}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </div>
  );
}
