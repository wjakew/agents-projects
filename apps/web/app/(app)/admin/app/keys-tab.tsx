'use client';

import type { AppKeyDto, AppKeyStatus, CreatedAppKeyDto } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Icons } from '@/components/icons';
import { QrImage } from '@/components/totp';
import {
  Alert,
  Button,
  Callout,
  ConfirmDialog,
  CopyButton,
  Field,
  Input,
  Lozenge,
  Modal,
  plural,
  RadioCards,
  Spinner,
} from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { type Expiry, ExpirySelect, expiryLabel, fmtDay } from '../agents/agent-forms';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';
const KEYS = ['mobile-app-keys'];

const STATUS: Record<AppKeyStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'grey' }> = {
  active: { label: 'Aktywny', tone: 'green' },
  grace: { label: 'Zastąpiony', tone: 'amber' },
  expired: { label: 'Wygasły', tone: 'grey' },
  revoked: { label: 'Odwołany', tone: 'red' },
};

function statusNote(k: AppKeyDto): string {
  if (k.status === 'grace' && k.graceUntil) return `działa do ${fmtDay(k.graceUntil)}`;
  if (k.status === 'active') return k.expiresAt ? `wygasa ${fmtDay(k.expiresAt)}` : 'bezterminowo';
  if (k.status === 'revoked' && k.revokedAt) return fmtDay(k.revokedAt);
  return '';
}

/** Lista kluczy aplikacji z akcjami. */
export function AppKeys() {
  const q = useQuery({ queryKey: KEYS, queryFn: () => api<AppKeyDto[]>('/mobile/admin/keys') });
  const [creating, setCreating] = useState(false);
  const [rotating, setRotating] = useState<AppKeyDto | null>(null);
  const [revoking, setRevoking] = useState<AppKeyDto | null>(null);
  const keys = q.data ?? [];
  const usable = keys.filter((k) => k.status === 'active').length;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-[1_1_320px] text-[13px] text-sub">
          Użytkownik podaje klucz w aplikacji po adresie serwera (albo skanuje kod QR). Klucz nie zastępuje
          logowania: dalej potrzebne są hasło i kod TOTP. Po odwołaniu klucza urządzenia, które go używają,
          poproszą o nowy klucz.
        </p>
        {keys.length ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            Nowy klucz aplikacji
          </Button>
        ) : null}
      </div>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      {q.isPending ? (
        <div className="grid place-items-center py-16 text-sub">
          <Spinner />
        </div>
      ) : keys.length === 0 ? (
        <div className="grid place-items-center rounded-md border border-dashed border-line px-6 py-14 text-center">
          <div className="max-w-md">
            <span className="mb-2 inline-grid size-10 place-items-center rounded-full bg-bluebg text-blue">
              {Icons.phone}
            </span>
            <h2 className="mb-1 text-base font-semibold">Aplikacja mobilna nie ma jeszcze klucza</h2>
            <p className="mb-4 text-sub">
              Utwórz klucz dla zespołu, który ma korzystać z aplikacji iOS. Możesz mieć kilka kluczy, np.
              osobny dla kontraktorów, i odwoływać je niezależnie.
            </p>
            <Button variant="primary" onClick={() => setCreating(true)}>
              Utwórz pierwszy klucz
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="mb-2 text-[13px] text-sub">
            Aktywne klucze: <b className="text-ink">{usable}</b> z {keys.length}
          </p>
          <div className="overflow-x-auto">
            <table className="ap-stack w-full border-collapse">
              <thead>
                <tr>
                  <th className={th}>Nazwa</th>
                  <th className={th}>Prefiks</th>
                  <th className={th}>Status</th>
                  <th className={th}>Urządzenia</th>
                  <th className={th}>Ostatnie użycie</th>
                  <th className={th}>Utworzył</th>
                  <th className={th}>
                    <span className="sr-only">Akcje</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const s = STATUS[k.status];
                  const note = statusNote(k);
                  return (
                    <tr key={k.id} className="hover:bg-soft">
                      <td className={`${td} font-semibold`}>{k.name}</td>
                      <td data-label="Prefiks" className={td}>
                        <code className="font-mono text-[13px]">{k.prefix}…</code>
                      </td>
                      <td data-label="Status" className={td}>
                        <Lozenge tone={s.tone}>{s.label}</Lozenge>
                        {note ? <span className="ml-2 text-xs text-sub">{note}</span> : null}
                      </td>
                      <td data-label="Urządzenia" className={`${td} text-sub tabular-nums`}>
                        {k.devices}
                      </td>
                      <td data-label="Ostatnie użycie" className={`${td} text-sub`}>
                        {k.lastUsedAt ? ago(k.lastUsedAt) : 'nigdy'}
                      </td>
                      <td data-label="Utworzył" className={`${td} text-sub`}>
                        {k.createdBy ?? '—'} · {fmtDay(k.createdAt)}
                      </td>
                      <td className={`${td} text-right whitespace-nowrap`}>
                        {k.status === 'active' ? (
                          <span className="inline-flex gap-1.5">
                            <Button onClick={() => setRotating(k)}>Rotuj</Button>
                            <Button variant="subtle" className="text-red" onClick={() => setRevoking(k)}>
                              Odwołaj
                            </Button>
                          </span>
                        ) : k.status === 'grace' ? (
                          <Button variant="subtle" className="text-red" onClick={() => setRevoking(k)}>
                            Odwołaj teraz
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <NewAppKeyDialog open={creating} onOpenChange={setCreating} />
      <RotateAppKeyDialog appKey={rotating} onClose={() => setRotating(null)} />
      <RevokeAppKeyDialog appKey={revoking} onClose={() => setRevoking(null)} />
    </>
  );
}

/** Sekret i kod QR: widoczne tylko w tym oknie. */
function AppKeyReveal({ created }: { created: CreatedAppKeyDto }) {
  const server = new URL(created.connectUri).searchParams.get('server') ?? '';
  return (
    <div>
      <Callout tone="amber" title="Klucz widać tylko teraz">
        W bazie zostaje tylko jego skrót. Przekaż go zespołowi bezpiecznym kanałem albo pokaż kod QR do
        zeskanowania w aplikacji.
      </Callout>
      <div className="mb-4 flex items-stretch gap-2 rounded-lg border border-line bg-soft p-1.5 pl-3">
        <span className="self-center text-sub">{Icons.key}</span>
        <code className="min-w-0 flex-1 self-center font-mono text-[13px] break-all select-all">
          {created.secret}
        </code>
        <CopyButton text={created.secret} variant="primary" />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <QrImage text={created.connectUri} size={168} alt="Kod QR z adresem serwera i kluczem aplikacji" />
        <div className="min-w-0 flex-[1_1_220px] text-[13px]">
          <p className="mb-2 font-semibold">Kod QR do aplikacji</p>
          <p className="mb-2 text-sub">
            Zawiera adres serwera i klucz. Po zeskanowaniu aplikacja od razu sprawdza serwer i przechodzi do
            logowania.
          </p>
          <p className="text-sub">
            Adres serwera: <code className="font-mono text-ink">{server}</code>
          </p>
        </div>
      </div>
    </div>
  );
}

function NewAppKeyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<Expiry>(null);
  const m = useMutation({
    mutationFn: () =>
      api<CreatedAppKeyDto>('/mobile/admin/keys', {
        body: {
          name,
          expiresAt: expiry === null ? null : new Date(Date.now() + expiry * 86_400_000).toISOString(),
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS }),
  });
  const close = () => {
    onOpenChange(false);
    window.setTimeout(() => {
      m.reset();
      setName('');
      setExpiry(null);
    }, 200);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  const fieldErr = m.error instanceof ApiError ? m.error.fieldErrors : {};
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      size={m.data ? 'lg' : 'md'}
      tone={m.data ? 'green' : 'blue'}
      icon={m.data ? Icons.checkCircle : Icons.phone}
      title={m.data ? 'Klucz aplikacji utworzony' : 'Nowy klucz aplikacji'}
      description={
        m.data
          ? `Klucz „${m.data.key.name}”. Skopiuj go albo pokaż kod QR przed zamknięciem okna.`
          : 'Nazwij klucz tak, żeby było wiadomo, kto go używa (np. zespół albo firma zewnętrzna).'
      }
      footer={
        m.data ? (
          <Button variant="primary" onClick={close}>
            Gotowe
          </Button>
        ) : (
          <>
            <Button variant="subtle" onClick={close}>
              Anuluj
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="new-app-key"
              busy={m.isPending}
              disabled={!name.trim()}
            >
              Utwórz klucz
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <AppKeyReveal created={m.data} />
      ) : (
        <form id="new-app-key" onSubmit={submit}>
          {m.error && !Object.keys(fieldErr).length ? <Alert>{m.error.message}</Alert> : null}
          <Field label="Nazwa" error={fieldErr.name}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!fieldErr.name}
                value={name}
                maxLength={80}
                autoFocus
                placeholder="np. Zespół produktowy"
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <Field
            label="Ważność"
            hint={`Klucz będzie działać ${expiryLabel(expiry)}.`}
            error={fieldErr.expiresAt}
          >
            {(id) => <ExpirySelect id={id} value={expiry} onChange={setExpiry} />}
          </Field>
        </form>
      )}
    </Modal>
  );
}

const GRACE: { value: number; label: string; description: string }[] = [
  { value: 7, label: '7 dni', description: 'Zalecane: czas na rozesłanie nowego klucza.' },
  { value: 1, label: '1 dzień', description: 'Gdy wszyscy dostaną nowy klucz od razu.' },
  { value: 30, label: '30 dni', description: 'Duży zespół albo urządzenia rzadko używane.' },
  { value: 0, label: 'Bez okresu', description: 'Stary klucz przestaje działać od razu (np. po wycieku).' },
];

function RotateAppKeyDialog({ appKey, onClose }: { appKey: AppKeyDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [grace, setGrace] = useState(7);
  const m = useMutation({
    mutationFn: (k: AppKeyDto) =>
      api<CreatedAppKeyDto>(`/mobile/admin/keys/${k.id}/rotate`, { body: { graceDays: grace } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEYS }),
  });
  const close = () => {
    onClose();
    window.setTimeout(() => {
      m.reset();
      setGrace(7);
    }, 200);
  };
  return (
    <Modal
      open={!!appKey}
      onOpenChange={(o) => !o && close()}
      size={m.data ? 'lg' : 'md'}
      tone={m.data ? 'green' : 'amber'}
      icon={m.data ? Icons.checkCircle : Icons.key}
      title={m.data ? 'Nowy klucz gotowy' : `Rotuj klucz „${appKey?.name ?? ''}”`}
      description={
        m.data
          ? grace === 0
            ? 'Stary klucz już nie działa. Przekaż zespołowi nowy.'
            : `Stary klucz działa jeszcze ${GRACE.find((g) => g.value === grace)?.label}. Przekaż zespołowi nowy.`
          : 'Powstanie nowy klucz o tej samej nazwie. Urządzenia ze starym kluczem trzeba przełączyć na nowy.'
      }
      footer={
        m.data ? (
          <Button variant="primary" onClick={close}>
            Gotowe
          </Button>
        ) : (
          <>
            <Button variant="subtle" onClick={close}>
              Anuluj
            </Button>
            <Button variant="primary" busy={m.isPending} onClick={() => appKey && m.mutate(appKey)}>
              Rotuj klucz
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <AppKeyReveal created={m.data} />
      ) : (
        <>
          {m.error ? <Alert>{m.error.message}</Alert> : null}
          <RadioCards
            legend="Jak długo działa stary klucz"
            value={grace}
            onChange={setGrace}
            options={GRACE}
            columns={2}
          />
        </>
      )}
    </Modal>
  );
}

function RevokeAppKeyDialog({ appKey, onClose }: { appKey: AppKeyDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [revokeDevices, setRevokeDevices] = useState(false);
  const m = useMutation({
    mutationFn: (k: AppKeyDto) =>
      api<AppKeyDto>(`/mobile/admin/keys/${k.id}/revoke`, { body: { revokeDevices } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEYS });
      qc.invalidateQueries({ queryKey: ['mobile-app-devices'] });
      close();
    },
  });
  const close = () => {
    onClose();
    window.setTimeout(() => {
      m.reset();
      setRevokeDevices(false);
    }, 200);
  };
  const n = appKey?.devices ?? 0;
  return (
    <ConfirmDialog
      open={!!appKey}
      onOpenChange={(o) => !o && close()}
      title={`Odwołać klucz „${appKey?.name ?? ''}”?`}
      description="Nowe połączenia tym kluczem przestaną działać od razu. Zalogowane aplikacje poproszą o nowy klucz i po jego podaniu działają dalej bez ponownego logowania."
      confirmLabel="Odwołaj klucz"
      busy={m.isPending}
      error={m.error?.message}
      irreversible
      onConfirm={() => appKey && m.mutate(appKey)}
    >
      {n > 0 ? (
        <label htmlFor="revoke-devices" className="flex cursor-pointer items-start gap-2.5">
          <input
            id="revoke-devices"
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--blue)]"
            checked={revokeDevices}
            onChange={(e) => setRevokeDevices(e.target.checked)}
          />
          <span>
            <span className="block text-sm font-medium">
              Wyloguj też {plural(n, ['urządzenie', 'urządzenia', 'urządzeń'])}
            </span>
            <span className="block text-xs leading-relaxed text-sub">
              Gdy klucz wyciekł albo osoby z tym kluczem nie powinny już mieć dostępu.
            </span>
          </span>
        </label>
      ) : null}
    </ConfirmDialog>
  );
}
