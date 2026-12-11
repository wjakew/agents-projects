'use client';

import type { AgentDto, RevokeAllKeysDto, UpdateAgentInput } from '@ap/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import {
  Alert,
  AsideTitle,
  Avatar,
  Button,
  ConfirmDialog,
  Field,
  Input,
  plural,
  Spinner,
} from '@/components/ui';
import { ago, emptyPersonOption, principalOptions } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { usePrincipals } from '@/lib/queries';
import { agentHref, describeAudit, useAgent, useAgentAudit } from './agent-data';
import { useSuspend } from './agent-shell';

function DangerRow({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-redbg px-4 py-3 first:border-t-0">
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="font-medium">{title}</p>
        <p className="text-[13px] text-sub">{text}</p>
      </div>
      {children}
    </div>
  );
}

export function AgentSettings() {
  const a = useAgent();
  const qc = useQueryClient();
  const people = usePrincipals();
  const audit = useAgentAudit(a.id, 10);
  const suspend = useSuspend(a);
  const [name, setName] = useState(a.name);
  const [description, setDescription] = useState(a.description);
  const [ownerId, setOwnerId] = useState<string | null>(a.owner?.id ?? null);
  const [saved, setSaved] = useState(false);
  const [revokeAll, setRevokeAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setName(a.name);
    setDescription(a.description);
    setOwnerId(a.owner?.id ?? null);
  }, [a]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['agents'] });
    qc.invalidateQueries({ queryKey: ['agent-audit', a.id] });
  };
  const save = useMutation({
    mutationFn: (body: UpdateAgentInput) => api<AgentDto>(`/agents/${a.id}`, { method: 'PATCH', body }),
    onSuccess: (next) => {
      qc.setQueryData(['agent', a.id], next);
      refresh();
      setSaved(true);
      window.setTimeout(() => setSaved(false), 3500);
    },
  });
  const revoke = useMutation({
    mutationFn: () => api<RevokeAllKeysDto>(`/agents/${a.id}/keys/revoke-all`, { method: 'POST' }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['agent', a.id] });
      refresh();
      setRevokeAll(false);
      setNotice(`Odwołano ${plural(r.revoked, ['klucz', 'klucze', 'kluczy'])}`);
    },
  });
  const err = save.error instanceof ApiError ? save.error : null;
  const dirty = name !== a.name || description !== a.description || ownerId !== (a.owner?.id ?? null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name, description, ownerId });
  };
  const active = a.keys.filter((k) => k.status === 'active').length;
  const suspended = a.status === 'suspended';
  const history = audit.data?.pages[0]?.items ?? [];

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid min-w-0 gap-6">
        <form onSubmit={submit} noValidate className="rounded-lg border border-line px-4 py-4">
          <h2 className="mb-3 text-sm font-semibold">Profil</h2>
          {saved ? <Alert tone="green">Zapisano zmiany</Alert> : null}
          {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
          <div className="flex items-start gap-3">
            <Avatar name={name || a.name} color="var(--agent)" size={40} />
            <div className="min-w-0 flex-1">
              <Field label="Nazwa *" error={err?.fieldErrors.name}>
                {(fid, d) => (
                  <Input
                    id={fid}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-invalid={!!err?.fieldErrors.name}
                    aria-describedby={d}
                  />
                )}
              </Field>
            </div>
          </div>
          <Field
            label="Opis"
            hint="Do czego służy agent; widać go na liście agentów."
            error={err?.fieldErrors.description}
          >
            {(fid, d) => (
              <Input
                id={fid}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                aria-describedby={d}
              />
            )}
          </Field>
          <Field label="Właściciel" hint="Osoba odpowiedzialna za agenta.">
            {(fid, d) => (
              <Picker
                id={fid}
                aria-describedby={d}
                searchPlaceholder="Szukaj osoby…"
                value={ownerId ?? ''}
                onChange={(v) => setOwnerId(v || null)}
                options={[emptyPersonOption('Brak'), ...principalOptions(people.data, { kind: 'user' })]}
              />
            )}
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="primary" type="submit" disabled={!dirty} busy={save.isPending}>
              Zapisz profil
            </Button>
          </div>
        </form>

        <section className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-4 py-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-agentbg text-agent [&_svg]:size-5">
            {Icons.package}
          </span>
          <div className="min-w-0 flex-[1_1_260px]">
            <h2 className="text-sm font-semibold">Pakiet startowy</h2>
            <p className="text-[13px] text-sub">
              Skill, prompt i konfiguracja MCP. Pobierz ponownie po zmianie uprawnień albo każ agentowi
              odświeżyć instrukcje z <code className="font-mono text-xs">GET /me/skill</code>.
            </p>
          </div>
          <Link
            href={`${agentHref(a.id, 'settings')}?connect=1`}
            scroll={false}
            className="inline-flex h-8 items-center rounded-[3px] bg-soft px-3 font-medium hover:bg-hover"
          >
            Otwórz kreator
          </Link>
        </section>

        <section aria-labelledby="danger-h">
          <h2 id="danger-h" className="mb-2 text-sm font-semibold text-red">
            Strefa ryzyka
          </h2>
          {notice ? <Alert tone="green">{notice}</Alert> : null}
          {suspend.error ? <Alert>{suspend.error.message}</Alert> : null}
          <div className="rounded-lg border border-red/40">
            <DangerRow
              title={suspended ? 'Wznów agenta' : 'Wstrzymaj agenta'}
              text={
                suspended
                  ? 'Klucze znów zaczną działać. Uprawnienia i historia zostały bez zmian.'
                  : 'Wszystkie klucze dostaną 401, dopóki nie wznowisz agenta. Nic nie jest usuwane.'
              }
            >
              <Button
                variant={suspended ? 'primary' : 'default'}
                busy={suspend.isPending}
                onClick={() => suspend.mutate()}
              >
                {suspended ? 'Wznów' : 'Wstrzymaj'}
              </Button>
            </DangerRow>
            <DangerRow
              title="Odwołaj wszystkie klucze"
              text={
                active
                  ? `Aktywne klucze (${active}) przestaną działać od razu i nie da się ich przywrócić. Agent połączy się dopiero z nowym kluczem.`
                  : 'Agent nie ma aktywnych kluczy.'
              }
            >
              <Button variant="danger" disabled={!active} onClick={() => setRevokeAll(true)}>
                Odwołaj wszystkie
              </Button>
            </DangerRow>
          </div>
        </section>
      </div>

      <aside className="min-w-0 rounded-lg border border-line px-4 py-3.5 lg:sticky lg:top-4">
        <AsideTitle>Ostatnie zmiany konfiguracji</AsideTitle>
        {audit.isPending ? (
          <p className="text-sub">
            <Spinner /> Ładowanie…
          </p>
        ) : (
          <ol className="grid gap-2.5 text-[13px]">
            {history.map((e) => (
              <li key={e.seq}>
                {describeAudit(e)}
                <span className="block text-xs text-sub">
                  {ago(e.at)}
                  {e.actor ? ` · ${e.actor.name}` : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
        <Link
          href={agentHref(a.id, 'activity')}
          className="mt-3 inline-block text-[13px] font-medium text-blue hover:underline"
        >
          Cała historia
        </Link>
      </aside>

      <ConfirmDialog
        open={revokeAll}
        onOpenChange={(o) => {
          if (!o) {
            setRevokeAll(false);
            revoke.reset();
          }
        }}
        icon={Icons.key}
        title={`Odwołać wszystkie klucze agenta ${a.name}?`}
        description="Klucze przestaną działać od razu. Agent nie połączy się, dopóki nie dostanie nowego klucza."
        confirmLabel={`Odwołaj ${plural(active, ['klucz', 'klucze', 'kluczy'])}`}
        irreversible
        busy={revoke.isPending}
        error={revoke.error?.message}
        onConfirm={() => revoke.mutate()}
      >
        <ul className="rounded-lg border border-line bg-side px-3.5 py-3 font-mono text-[13px]">
          {a.keys
            .filter((k) => k.status === 'active')
            .map((k) => (
              <li key={k.id}>
                {k.prefix}… <span className="font-sans text-sub">{k.name}</span>
              </li>
            ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
