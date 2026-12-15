'use client';

import type { AdminMobileDeviceDto } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Icons } from '@/components/icons';
import { Alert, Avatar, Button, ConfirmDialog, cx, Lozenge, Spinner } from '@/components/ui';
import { ago } from '@/components/work';
import { api } from '@/lib/api';
import { fmtDay } from '../agents/agent-forms';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';
type Status = 'active' | 'revoked' | 'all';
const FILTERS: { value: Status; label: string }[] = [
  { value: 'active', label: 'Zalogowane' },
  { value: 'revoked', label: 'Wylogowane' },
  { value: 'all', label: 'Wszystkie' },
];
export const DEVICES = ['mobile-app-devices'];

/** Urządzenia z zalogowaną aplikacją mobilną: kto, czym, kiedy ostatnio; zdalne wylogowanie. */
export function AppDevices() {
  const [status, setStatus] = useState<Status>('active');
  const q = useQuery({
    queryKey: [...DEVICES, status],
    queryFn: () => api<AdminMobileDeviceDto[]>(`/mobile/admin/devices?status=${status}`),
  });
  const [revoking, setRevoking] = useState<AdminMobileDeviceDto | null>(null);
  const devices = q.data ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-[1_1_320px] text-[13px] text-sub">
          Każde logowanie w aplikacji to osobne urządzenie. Wylogowanie kończy jego sesję od razu, także
          otwarty strumień zdarzeń; zmiana hasła, reset TOTP i zablokowanie konta wylogowują wszystkie
          urządzenia osoby.
        </p>
        <fieldset className="inline-flex rounded-md border border-line p-0.5">
          <legend className="sr-only">Pokaż urządzenia</legend>
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={status === f.value}
              onClick={() => setStatus(f.value)}
              className={cx(
                'h-7 rounded px-2.5 text-[13px] font-medium',
                status === f.value ? 'bg-bluebg text-blue' : 'text-sub hover:text-ink',
              )}
            >
              {f.label}
            </button>
          ))}
        </fieldset>
      </div>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      {q.isPending ? (
        <div className="grid place-items-center py-16 text-sub">
          <Spinner />
        </div>
      ) : devices.length === 0 ? (
        <div className="grid place-items-center rounded-md border border-dashed border-line px-6 py-14 text-center">
          <div className="max-w-md">
            <span className="mb-2 inline-grid size-10 place-items-center rounded-full bg-bluebg text-blue">
              {Icons.phone}
            </span>
            <h2 className="mb-1 text-base font-semibold">
              {status === 'revoked'
                ? 'Brak wylogowanych urządzeń'
                : 'Nikt nie jest jeszcze zalogowany w aplikacji'}
            </h2>
            <p className="text-sub">
              Urządzenie pojawi się tu po pierwszym logowaniu w aplikacji iOS kluczem z zakładki Klucze.
            </p>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="ap-stack w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Urządzenie</th>
                <th className={th}>Osoba</th>
                <th className={th}>Klucz</th>
                <th className={th}>Aplikacja</th>
                <th className={th}>Ostatnia aktywność</th>
                <th className={th}>
                  <span className="sr-only">Akcje</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className="hover:bg-soft">
                  <td className={td}>
                    <span className="block font-semibold">{d.name}</span>
                    <span className="text-xs text-sub">
                      {d.model} · iOS {d.osVersion}
                    </span>
                  </td>
                  <td data-label="Osoba" className={td}>
                    <span className="inline-flex items-center gap-2">
                      <Avatar name={d.user.name} color="var(--blue)" size={22} />
                      <span>
                        <span className="block">{d.user.name}</span>
                        <span className="text-xs text-sub">{d.user.email}</span>
                      </span>
                    </span>
                  </td>
                  <td data-label="Klucz" className={`${td} text-sub`}>
                    {d.appKey.name}
                  </td>
                  <td data-label="Aplikacja" className={td}>
                    <span className="mr-2 font-mono text-[13px]">{d.appVersion}</span>
                    {d.push.enabled ? <Lozenge tone="green">Push</Lozenge> : null}
                    {d.attest ? (
                      <Lozenge tone={d.attest === 'production' ? 'blue' : 'grey'}>
                        {d.attest === 'production' ? 'App Attest' : 'App Attest (dev)'}
                      </Lozenge>
                    ) : null}
                  </td>
                  <td data-label="Ostatnia aktywność" className={`${td} text-sub`}>
                    {d.revokedAt ? (
                      <Lozenge tone="grey">Wylogowane {fmtDay(d.revokedAt)}</Lozenge>
                    ) : (
                      <>
                        {ago(d.lastSeenAt)}
                        {d.lastIp ? <span className="block font-mono text-xs">{d.lastIp}</span> : null}
                      </>
                    )}
                  </td>
                  <td className={`${td} text-right whitespace-nowrap`}>
                    {d.revokedAt ? null : (
                      <Button variant="subtle" className="text-red" onClick={() => setRevoking(d)}>
                        Wyloguj
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <RevokeDeviceDialog device={revoking} onClose={() => setRevoking(null)} />
    </>
  );
}

function RevokeDeviceDialog({
  device,
  onClose,
}: {
  device: AdminMobileDeviceDto | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (d: AdminMobileDeviceDto) => api<void>(`/mobile/admin/devices/${d.id}/revoke`, { body: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: DEVICES });
      qc.invalidateQueries({ queryKey: ['mobile-app-keys'] });
      close();
    },
  });
  const close = () => {
    onClose();
    window.setTimeout(() => m.reset(), 200);
  };
  return (
    <ConfirmDialog
      open={!!device}
      onOpenChange={(o) => !o && close()}
      title={`Wylogować „${device?.name ?? ''}”?`}
      description={`${device?.user.name ?? ''} zobaczy ekran logowania przy następnym otwarciu aplikacji. Konto i dane zostają bez zmian.`}
      confirmLabel="Wyloguj urządzenie"
      busy={m.isPending}
      error={m.error?.message}
      onConfirm={() => device && m.mutate(device)}
    />
  );
}
