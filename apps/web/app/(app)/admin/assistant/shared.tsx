'use client';

import type { AssistantSettingsDto, UpdateAssistantSettingsInput } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Alert, cx, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { assistantKeys } from '@/lib/assistant';

export const SETTINGS = ['admin-assistant-settings'];

export function useAdminSettings() {
  return useQuery({
    queryKey: SETTINGS,
    queryFn: () => api<AssistantSettingsDto>('/admin/assistant/settings'),
  });
}

/** Zapis ustawień: API przyjmuje całość, więc zakładka nadpisuje tylko swoje pola. */
export function toInput(s: AssistantSettingsDto): UpdateAssistantSettingsInput {
  return {
    enabled: s.enabled,
    provider: s.provider,
    model: s.model,
    baseUrl: s.baseUrl,
    displayName: s.displayName,
    instructions: s.instructions,
    allowedRoles: s.allowedRoles,
    mentionsEnabled: s.mentionsEnabled,
    answerAgents: s.answerAgents,
    monthlyBudgetUsd: s.monthlyBudgetUsd,
    dailyRequestsPerUser: s.dailyRequestsPerUser,
    maxSteps: s.maxSteps,
    maxWritesPerRun: s.maxWritesPerRun,
    priceInputUsd: s.priceInputUsd,
    priceOutputUsd: s.priceOutputUsd,
    priceCachedUsd: s.priceCachedUsd,
    retentionDays: s.retentionDays,
  };
}

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateAssistantSettingsInput) =>
      api<AssistantSettingsDto>('/admin/assistant/settings', { method: 'PUT', body }),
    onSuccess: (s) => {
      qc.setQueryData(SETTINGS, s);
      // Zakładka Agent i nawigacja zależą od tego, czy agent jest włączony.
      void qc.invalidateQueries({ queryKey: assistantKeys.status });
    },
  });
}

export function Loading({ error }: { error?: Error | null }) {
  if (error) return <Alert>{error.message}</Alert>;
  return (
    <div className="grid place-items-center py-16 text-sub">
      <Spinner />
    </div>
  );
}

export function Panel({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('rounded-md border border-line p-4', className)}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <span className="flex-1" />
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Przełącznik (role="switch") z opisem; cały wiersz jest klikalny. */
export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full cursor-pointer items-start gap-3 rounded-[3px] py-2 text-left"
    >
      <span
        aria-hidden
        className={cx(
          'relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition',
          checked ? 'bg-green' : 'bg-line',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 size-4 rounded-full bg-white shadow transition-all',
            checked ? 'left-[18px]' : 'left-0.5',
          )}
        />
      </span>
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {hint ? <span className="block text-[13px] text-sub">{hint}</span> : null}
      </span>
    </button>
  );
}

export const usd = (v: number) =>
  `$${v.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 1 ? 4 : 2 })}`;
export const num = (v: number) => v.toLocaleString('pl-PL');
