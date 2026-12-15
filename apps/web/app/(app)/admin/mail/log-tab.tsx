'use client';

import {
  MAIL_DELIVERY_STATUS_LABELS,
  MAIL_KIND_LABELS,
  type MailDeliveryDto,
  type MailDeliveryPageDto,
  type MailDeliveryStatus,
} from '@ap/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Button, cx, EmptyState, FilterInput, Lozenge } from '@/components/ui';
import { api } from '@/lib/api';
import { Loading, OVERVIEW, when } from './shared';

type Filter = 'all' | 'problem' | 'queued';
const FILTERS: [Filter, string][] = [
  ['all', 'Wszystkie'],
  ['problem', 'Nie doszło'],
  ['queued', 'W kolejce'],
];
const TONE: Record<MailDeliveryStatus, 'green' | 'red' | 'amber' | 'blue' | 'grey'> = {
  sent: 'green',
  queued: 'blue',
  failed: 'red',
  bounced: 'red',
  complained: 'amber',
  suppressed: 'grey',
};

/** Dziennik wysyłek: filtr, wyszukiwanie, szczegóły wiadomości i ponowienie nieudanej. */
export function MailLog() {
  const qc = useQueryClient();
  const params = useSearchParams();
  const [filter, setFilter] = useState<Filter>((params.get('filter') as Filter) ?? 'all');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const key = ['mail-log', filter, search];
  const q = useInfiniteQuery({
    queryKey: key,
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const s = new URLSearchParams({ filter, limit: '50' });
      if (search.trim()) s.set('q', search.trim());
      if (pageParam) s.set('before', pageParam);
      return api<MailDeliveryPageDto>(`/admin/mail/deliveries?${s}`);
    },
    getNextPageParam: (p) => p.nextBefore ?? undefined,
  });
  const retry = useMutation({
    mutationFn: (id: string) => api<MailDeliveryDto>(`/admin/mail/deliveries/${id}/retry`, { body: {} }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['mail-log'] });
      void qc.invalidateQueries({ queryKey: OVERVIEW });
    },
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="w-full">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterInput
          placeholder="Szukaj adresu lub tematu"
          aria-label="Szukaj w dzienniku"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <fieldset className="inline-flex overflow-hidden rounded-[3px] border border-line">
          <legend className="sr-only">Status</legend>
          {FILTERS.map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={cx(
                'cursor-pointer px-3 py-1 text-[13px] font-medium',
                filter === k ? 'bg-bluebg text-blue' : 'text-sub hover:bg-soft',
              )}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <span className="flex-1" />
        <span className="text-xs text-sub">Historia z 90 dni</span>
      </div>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      {!q.data ? (
        <Loading />
      ) : !items.length ? (
        <EmptyState title={filter === 'all' && !search ? 'Jeszcze nic nie wysłano' : 'Brak wiadomości'}>
          {filter === 'all' && !search
            ? 'Tu pojawi się każda wiadomość: zaproszenia, resety haseł, e-maile zbiorcze i przypomnienia.'
            : 'Zmień filtr albo wyszukiwanie.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b-2 border-line text-left text-xs text-sub">
                <th className="py-1.5 pr-3 font-semibold">Kiedy</th>
                <th className="px-3 py-1.5 font-semibold">Do</th>
                <th className="px-3 py-1.5 font-semibold max-md:hidden">Temat</th>
                <th className="px-3 py-1.5 font-semibold max-md:hidden">Rodzaj</th>
                <th className="px-3 py-1.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <Row
                  key={d.id}
                  d={d}
                  open={open === d.id}
                  onToggle={() => setOpen(open === d.id ? null : d.id)}
                  onRetry={() => retry.mutate(d.id)}
                  retrying={retry.isPending && retry.variables === d.id}
                  retryError={retry.variables === d.id ? retry.error?.message : undefined}
                />
              ))}
            </tbody>
          </table>
          {q.hasNextPage ? (
            <div className="mt-3">
              <Button busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                Pokaż starsze
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Row({
  d,
  open,
  onToggle,
  onRetry,
  retrying,
  retryError,
}: {
  d: MailDeliveryDto;
  open: boolean;
  onToggle: () => void;
  onRetry: () => void;
  retrying: boolean;
  retryError?: string;
}) {
  return (
    <>
      <tr className={cx('border-b border-line', open && 'bg-bluebg')}>
        <td className="py-2 pr-3 whitespace-nowrap">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="cursor-pointer text-left text-blue hover:underline"
          >
            {when(d.createdAt)}
          </button>
        </td>
        <td className="px-3 py-2 break-all">{d.to}</td>
        <td className="px-3 py-2 max-md:hidden">{d.subject}</td>
        <td className="px-3 py-2 whitespace-nowrap max-md:hidden">{MAIL_KIND_LABELS[d.kind]}</td>
        <td className="px-3 py-2">
          <Lozenge tone={TONE[d.status]}>
            {MAIL_DELIVERY_STATUS_LABELS[d.status]}
            {d.status === 'queued' && d.attempts ? ` ${d.attempts}/5` : ''}
          </Lozenge>
        </td>
      </tr>
      {open ? (
        <tr className="border-b border-line bg-soft">
          <td colSpan={5} className="px-3 py-3">
            <p className="mb-1 font-medium md:hidden">{d.subject}</p>
            <ul className="grid gap-0.5 text-[13px]">
              <li>Utworzono: {when(d.createdAt)}</li>
              <li>Próby: {d.attempts}</li>
              {d.sentAt ? <li>Przyjęte przez dostawcę: {when(d.sentAt)}</li> : null}
              {d.providerId ? (
                <li className="break-all">
                  Message-ID: <code className="font-mono text-xs">{d.providerId}</code>
                </li>
              ) : null}
              {d.eventAt ? <li>Zdarzenie od dostawcy: {when(d.eventAt)}</li> : null}
              {d.error ? <li className="text-red">Błąd: {d.error}</li> : null}
            </ul>
            {d.canRetry ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button busy={retrying} onClick={onRetry}>
                  Wyślij ponownie
                </Button>
                {retryError ? <span className="text-[13px] text-red">{retryError}</span> : null}
              </div>
            ) : d.status === 'failed' ? (
              <p className="mt-2 text-xs text-sub">
                Treść usunięto po 3 dniach, więc tej wiadomości nie da się ponowić.
              </p>
            ) : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}
