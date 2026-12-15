'use client';

import type { MailOverviewDto, MailSettingsDto } from '@ap/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Alert, Spinner } from '@/components/ui';
import { api } from '@/lib/api';

export const OVERVIEW = ['mail-overview'];

export function useOverview() {
  return useQuery({ queryKey: OVERVIEW, queryFn: () => api<MailOverviewDto>('/admin/mail/overview') });
}

/** Po zmianie ustawień: zapis w podglądzie bez ponownego pobierania. */
export function useSetSettings() {
  const qc = useQueryClient();
  return (settings: MailSettingsDto) =>
    qc.setQueryData<MailOverviewDto>(OVERVIEW, (o) => (o ? { ...o, settings } : o));
}

export function Loading({ error }: { error?: Error | null }) {
  if (error) return <Alert>{error.message}</Alert>;
  return (
    <div className="grid place-items-center py-16 text-sub">
      <Spinner />
    </div>
  );
}

export function Panel({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-md border border-line p-4">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <span className="flex-1" />
        {aside}
      </div>
      {children}
    </section>
  );
}

const fmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });
const time = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });
/** Dziś: sama godzina; wcześniej: data i godzina. */
export function when(iso: string): string {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? time.format(d) : fmt.format(d);
}
