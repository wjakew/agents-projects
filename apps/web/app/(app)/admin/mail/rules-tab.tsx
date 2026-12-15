'use client';

import {
  DIGEST_DELAYS_MIN,
  NOTIFICATION_TYPE_NAMES,
  NOTIFICATION_TYPES,
  type NotificationChannels,
  type NotificationPolicyDto,
  type NotificationType,
  type UpdateNotificationPolicyInput,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Alert, Button, cx, Field, Input } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { Loading, Panel } from './shared';

const KEY = ['notification-policy'];
const DELAY_LABEL: Record<number, string> = { 5: '5 min', 15: '15 min', 60: '1 godz.', 1440: 'Raz dziennie' };
type Form = {
  channels: NotificationChannels;
  digestDelayMin: number;
  quiet: boolean;
  start: string;
  end: string;
};
const toForm = (p: NotificationPolicyDto): Form => ({
  channels: p.channels,
  digestDelayMin: p.digestDelayMin,
  quiet: !!p.quietHours,
  start: p.quietHours?.start ?? '20:00',
  end: p.quietHours?.end ?? '07:00',
});

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      className="size-4 cursor-pointer accent-[var(--blue)]"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

/** Zasady powiadomień organizacji: kanały dla typów, e-mail zbiorczy i godziny ciszy. */
export function NotificationRules() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => api<NotificationPolicyDto>('/admin/notifications/policy'),
  });
  const [f, setF] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data && !f) setF(toForm(q.data));
  }, [q.data, f]);
  const save = useMutation({
    mutationFn: (body: UpdateNotificationPolicyInput) =>
      api<NotificationPolicyDto>('/admin/notifications/policy', { method: 'PUT', body }),
    onSuccess: (p) => {
      qc.setQueryData(KEY, p);
      setF(toForm(p));
      setSaved(true);
    },
  });
  if (!q.data || !f) return <Loading error={q.error} />;
  const err = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(q.data));
  const edit = (next: Partial<Form>) => {
    setSaved(false);
    setF({ ...f, ...next });
  };
  const rule = (t: NotificationType, k: 'email' | 'push' | 'locked', v: boolean) =>
    edit({ channels: { ...f.channels, [t]: { ...f.channels[t], [k]: v } } });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      channels: f.channels,
      digestDelayMin: f.digestDelayMin,
      quietHours: f.quiet ? { start: f.start, end: f.end } : null,
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Panel title="Kanały dla typów powiadomień">
        <p className="mb-3 text-[13px] text-sub">
          Ustawienia domyślne dla osób, które nie zmieniły własnych. W aplikacji powiadomienia są zawsze. Typ
          obowiązkowy przychodzi według tych ustawień, nawet gdy ktoś wyłączył e-maile.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b-2 border-line text-left text-xs text-sub">
                <th className="py-1.5 pr-3 font-semibold">Typ</th>
                <th className="px-3 py-1.5 text-center font-semibold">E-mail</th>
                <th className="px-3 py-1.5 text-center font-semibold">Push (iOS)</th>
                <th className="px-3 py-1.5 text-center font-semibold">Obowiązkowe</th>
              </tr>
            </thead>
            <tbody>
              {NOTIFICATION_TYPES.map((t) => {
                const r = f.channels[t];
                const name = NOTIFICATION_TYPE_NAMES[t];
                return (
                  <tr key={t} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3">{name}</td>
                    <td className="px-3 py-2 text-center">
                      <Toggle
                        checked={r.email}
                        onChange={(v) => rule(t, 'email', v)}
                        label={`${name}: e-mail`}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Toggle checked={r.push} onChange={(v) => rule(t, 'push', v)} label={`${name}: push`} />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Toggle
                        checked={r.locked}
                        onChange={(v) => rule(t, 'locked', v)}
                        label={`${name}: obowiązkowe`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="E-mail zbiorczy">
          <fieldset>
            <legend className="mb-1.5 text-xs font-semibold text-sub">Wyślij nieprzeczytane po</legend>
            <div className="inline-flex flex-wrap overflow-hidden rounded-[3px] border border-line">
              {DIGEST_DELAYS_MIN.map((m) => (
                <label
                  key={m}
                  className={cx(
                    'cursor-pointer px-3 py-1.5 text-[13px] font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue',
                    f.digestDelayMin === m ? 'bg-bluebg text-blue' : 'text-sub hover:bg-soft',
                  )}
                >
                  <input
                    type="radio"
                    name="delay"
                    className="sr-only"
                    checked={f.digestDelayMin === m}
                    onChange={() => edit({ digestDelayMin: m })}
                  />
                  {DELAY_LABEL[m]}
                </label>
              ))}
            </div>
          </fieldset>
          <p className="mt-2 text-xs text-sub">
            Dłuższe opóźnienie to mniej wiadomości i mniejsze zużycie limitu.
          </p>
        </Panel>
        <Panel title="Godziny ciszy dla e-maili">
          <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 cursor-pointer accent-[var(--blue)]"
              checked={f.quiet}
              onChange={(e) => edit({ quiet: e.target.checked })}
            />
            Wstrzymuj e-maile zbiorcze ({q.data.timeZone})
          </label>
          {f.quiet ? (
            <div className="grid grid-cols-2 gap-x-3">
              <Field label="Od" error={err['quietHours.start'] ?? err.quietHours}>
                {(id, d) => (
                  <Input
                    id={id}
                    aria-describedby={d}
                    type="time"
                    value={f.start}
                    onChange={(e) => edit({ start: e.target.value })}
                  />
                )}
              </Field>
              <Field label="Do" error={err['quietHours.end']}>
                {(id, d) => (
                  <Input
                    id={id}
                    aria-describedby={d}
                    type="time"
                    value={f.end}
                    onChange={(e) => edit({ end: e.target.value })}
                  />
                )}
              </Field>
            </div>
          ) : null}
          <p className="text-xs text-sub">
            Zbiorczy e-mail z tego czasu przychodzi po ciszy. Zaproszenia i resety haseł wychodzą od razu.
          </p>
        </Panel>
      </div>

      {save.error && !Object.keys(err).length ? <Alert>{save.error.message}</Alert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" type="submit" busy={save.isPending} disabled={!dirty}>
          Zapisz zasady
        </Button>
        <span aria-live="polite" className="text-[13px]">
          {saved && !dirty ? (
            <span className="text-green">Zapisano.</span>
          ) : (
            <span className="text-sub">Zmiana obejmie osoby, które nie zmieniły własnych ustawień.</span>
          )}
        </span>
      </div>
    </form>
  );
}
