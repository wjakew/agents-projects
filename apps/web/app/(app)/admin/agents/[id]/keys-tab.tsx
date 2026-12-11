'use client';

import type { ApiKeyDto } from '@ap/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, AsideTitle, Button, cx, Lozenge, plural, Spinner } from '@/components/ui';
import { ago } from '@/components/work';
import { api } from '@/lib/api';
import { fmtDay, KeyStatus } from '../agent-forms';
import { daysLeft, describeAudit, expiringSoon, useAgent, useAgentAudit } from './agent-data';
import { IpDialog, NewKeyDialog, RevokeKeyDialog, RotateKeyDialog } from './key-dialogs';

const DAY = 86_400_000;

/** Pasek ważności: ile z okresu klucza już minęło. */
function ExpiryBar({ k }: { k: ApiKeyDto }) {
  if (!k.expiresAt)
    return <p className="text-xs text-sub">Bezterminowy: zalecamy ustawić ważność przy rotacji.</p>;
  const start = new Date(k.createdAt).getTime();
  const end = new Date(k.expiresAt).getTime();
  const used = Math.min(1, Math.max(0, (Date.now() - start) / Math.max(end - start, DAY)));
  const d = daysLeft(k)!;
  const soon = expiringSoon(k);
  return (
    <div>
      <div className="h-1.5 rounded-full bg-soft" aria-hidden>
        <div
          className={cx('h-1.5 rounded-full', soon ? 'bg-amber' : 'bg-viz-1')}
          style={{ width: `${used * 100}%` }}
        />
      </div>
      <p className={cx('mt-1 text-xs', soon ? 'font-medium text-amber' : 'text-sub')}>
        Wygasa {fmtDay(k.expiresAt)} · {d <= 0 ? 'dziś' : `zostało ${plural(d, ['dzień', 'dni', 'dni'])}`}
      </p>
    </div>
  );
}

function KeyCard({
  k,
  onIp,
  onRotate,
  onRevoke,
}: {
  k: ApiKeyDto;
  onIp: () => void;
  onRotate: () => void;
  onRevoke: () => void;
}) {
  return (
    <article
      className={cx('rounded-lg border px-4 py-3.5', expiringSoon(k) ? 'border-amber' : 'border-line')}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <code className="font-mono text-[13px] font-semibold">{k.prefix}…</code>
        <span className="min-w-0 flex-1 truncate font-medium">{k.name || 'bez nazwy'}</span>
        {expiringSoon(k) ? <Lozenge tone="amber">Wkrótce wygasa</Lozenge> : <KeyStatus status={k.status} />}
      </div>
      <dl className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-4">
        <div>
          <dt className="text-xs text-sub">Utworzony</dt>
          <dd>
            {fmtDay(k.createdAt)}
            {k.rotatedFromId ? <span className="text-sub"> · po rotacji</span> : null}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-sub">Ostatnie użycie</dt>
          <dd>{k.lastUsedAt ? ago(k.lastUsedAt) : 'nigdy'}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-sub">Adresy IP</dt>
          <dd className="truncate font-mono text-xs leading-5">
            {k.allowedIps.length ? (
              k.allowedIps.join(', ')
            ) : (
              <span className="font-sans text-[13px]">dowolne</span>
            )}
          </dd>
        </div>
      </dl>
      <ExpiryBar k={k} />
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <Button variant={expiringSoon(k) ? 'primary' : 'default'} onClick={onRotate}>
          Rotacja
        </Button>
        <Button onClick={onIp}>Adresy IP</Button>
        <span className="flex-1" />
        <Button variant="subtle" className="text-red" onClick={onRevoke}>
          Odwołaj
        </Button>
      </div>
    </article>
  );
}

export function AgentKeys() {
  const a = useAgent();
  const qc = useQueryClient();
  const [keyOpen, setKeyOpen] = useState(false);
  const [rotating, setRotating] = useState<ApiKeyDto | null>(null);
  const [ipKey, setIpKey] = useState<ApiKeyDto | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const audit = useAgentAudit(a.id);
  const active = a.keys.filter((k) => k.status === 'active');
  const inactive = a.keys.filter((k) => k.status !== 'active');
  const history = (audit.data?.pages.flatMap((p) => p.items) ?? []).filter((e) =>
    e.type.startsWith('agent.key_'),
  );

  const revoke = useMutation({
    mutationFn: (keyId: string) => api(`/agents/${a.id}/keys/${keyId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agent', a.id] });
      qc.invalidateQueries({ queryKey: ['agents'] });
      qc.invalidateQueries({ queryKey: ['agent-audit', a.id] });
      setRevoking(null);
      setToast('Klucz odwołany');
      window.setTimeout(() => setToast(null), 3500);
    },
  });

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold">
            Aktywne klucze <span className="font-normal text-sub">· {active.length}</span>
          </h2>
          <Button variant="primary" onClick={() => setKeyOpen(true)}>
            + Nowy klucz
          </Button>
        </div>
        {toast ? <Alert tone="green">{toast}</Alert> : null}
        {revoke.error ? <Alert>{revoke.error.message}</Alert> : null}
        {active.length ? (
          <div className="grid gap-3">
            {active.map((k) => (
              <KeyCard
                key={k.id}
                k={k}
                onIp={() => setIpKey(k)}
                onRotate={() => setRotating(k)}
                onRevoke={() => setRevoking(k)}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center">
            <p className="font-semibold">Brak aktywnych kluczy</p>
            <p className="mt-1 mb-3 text-[13px] text-sub">Bez klucza agent nie połączy się z API.</p>
            <Button variant="primary" onClick={() => setKeyOpen(true)}>
              + Nowy klucz
            </Button>
          </div>
        )}
        {inactive.length ? (
          <details className="mt-5">
            <summary className="cursor-pointer text-sm font-semibold">
              Nieaktywne klucze <span className="font-normal text-sub">· {inactive.length}</span>
            </summary>
            <ul className="mt-2">
              {inactive.map((k) => (
                <li
                  key={k.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 text-[13px]"
                >
                  <code className="font-mono text-xs">{k.prefix}…</code>
                  <span className="min-w-0 flex-1 truncate">{k.name || 'bez nazwy'}</span>
                  <KeyStatus status={k.status} />
                  <span className="text-sub">
                    {k.revokedAt ? `odwołany ${fmtDay(k.revokedAt)}` : `wygasł ${fmtDay(k.expiresAt)}`}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      <aside className="min-w-0 rounded-lg border border-line px-4 py-3.5 lg:sticky lg:top-4">
        <AsideTitle>Historia kluczy</AsideTitle>
        {audit.isPending ? (
          <p className="text-sub">
            <Spinner /> Ładowanie…
          </p>
        ) : history.length ? (
          <ol className="grid gap-2.5 text-[13px]">
            {history.slice(0, 12).map((e) => (
              <li key={e.seq}>
                {describeAudit(e)}
                <span className="block text-xs text-sub">
                  {ago(e.at)}
                  {e.actor ? ` · ${e.actor.name}` : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-[13px] text-sub">Brak zmian kluczy.</p>
        )}
        <p className="mt-3 border-t border-line pt-3 text-xs text-sub">
          Klucze zapisujemy tylko jako skrót: pełny klucz widać raz, przy utworzeniu albo rotacji.
        </p>
      </aside>

      <NewKeyDialog agent={a} open={keyOpen} onOpenChange={setKeyOpen} />
      <RotateKeyDialog agent={a} k={rotating} onClose={() => setRotating(null)} />
      <IpDialog agent={a} k={ipKey} onClose={() => setIpKey(null)} />
      <RevokeKeyDialog
        k={revoking}
        onClose={() => {
          setRevoking(null);
          revoke.reset();
        }}
        onConfirm={(k) => revoke.mutate(k.id)}
        busy={revoke.isPending}
        error={revoke.error?.message}
      />
    </div>
  );
}
