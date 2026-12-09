'use client';

import {
  type CreatedWebhookDto,
  EVENT_TYPE_LABELS,
  FEED_EVENT_TYPES,
  type FeedEventType,
  type WebhookDeliveryDto,
  type WebhookDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Alert, Button, Field, Input, Lozenge, Modal, Spinner } from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { useProjects } from '@/lib/queries';
import { SecretReveal, sectionTitle } from '../agent-forms';

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2 align-middle';
const fullFmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'short', timeStyle: 'medium' });

function DeliveryStatus({ d }: { d: Pick<WebhookDeliveryDto, 'status' | 'responseStatus'> }) {
  if (d.status === 'succeeded') return <Lozenge tone="green">Dostarczono</Lozenge>;
  if (d.status === 'failed') return <Lozenge tone="red">Nieudane</Lozenge>;
  return <Lozenge tone="amber">W kolejce</Lozenge>;
}

function CreateWebhookDialog({
  agentId,
  open,
  onOpenChange,
}: {
  agentId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const projects = useProjects();
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [all, setAll] = useState(true);
  const [types, setTypes] = useState<FeedEventType[]>([
    'task.created',
    'task.status_changed',
    'task.assigned',
  ]);
  const [projectKeys, setProjectKeys] = useState<string[]>([]);
  const [includeOwn, setIncludeOwn] = useState(false);
  const m = useMutation({
    mutationFn: () =>
      api<CreatedWebhookDto>('/webhooks', {
        body: { agentId, url, description, eventTypes: all ? [] : types, projectKeys, includeOwn },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['webhooks', agentId] }),
  });
  const err = m.error instanceof ApiError ? m.error : null;
  const close = () => {
    onOpenChange(false);
    window.setTimeout(() => {
      m.reset();
      setUrl('');
      setDescription('');
      setAll(true);
      setProjectKeys([]);
      setIncludeOwn(false);
    }, 200);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      title={m.data ? 'Webhook dodany' : 'Nowy webhook'}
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
            <Button variant="primary" type="submit" form="hook-form" busy={m.isPending}>
              Dodaj webhook
            </Button>
          </>
        )
      }
    >
      {m.data ? (
        <SecretReveal secret={m.data.secret} kind="webhook" />
      ) : (
        <form id="hook-form" onSubmit={submit} noValidate>
          {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
          <Field
            label="Adres URL *"
            error={err?.fieldErrors.url}
            hint="Agent dostanie POST z JSON przy każdej zmianie."
          >
            {(id, d) => (
              <Input
                id={id}
                autoFocus
                type="url"
                inputMode="url"
                autoComplete="off"
                placeholder="https://hermes.example.com/hooks/agents-project"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-invalid={!!err?.fieldErrors.url}
                aria-describedby={d}
              />
            )}
          </Field>
          <Field label="Opis">
            {(id) => <Input id={id} value={description} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
          <fieldset className="mb-4">
            <legend className="mb-1.5 text-xs font-semibold text-sub">Zdarzenia</legend>
            <label className="mb-1 flex items-center gap-2 text-[13px]">
              <input type="radio" checked={all} onChange={() => setAll(true)} /> Wszystkie zmiany w zakresie
              agenta
            </label>
            <label className="mb-1 flex items-center gap-2 text-[13px]">
              <input type="radio" checked={!all} onChange={() => setAll(false)} /> Wybrane
            </label>
            {!all ? (
              <div className="ml-6 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                {FEED_EVENT_TYPES.map((t) => (
                  <label key={t} className="flex items-center gap-2 py-0.5 text-[13px]">
                    <input
                      type="checkbox"
                      checked={types.includes(t)}
                      onChange={() => setTypes(toggle(types, t))}
                    />
                    {EVENT_TYPE_LABELS[t]}
                  </label>
                ))}
              </div>
            ) : null}
          </fieldset>
          <fieldset className="mb-4">
            <legend className="mb-1.5 text-xs font-semibold text-sub">Projekty</legend>
            <p className="mb-1 text-xs text-sub">Bez zaznaczenia: cały zakres agenta.</p>
            <div className="flex flex-wrap gap-x-4">
              {projects.data
                ?.filter((p) => p.status === 'active')
                .map((p) => (
                  <label key={p.key} className="flex items-center gap-2 py-0.5 text-[13px]">
                    <input
                      type="checkbox"
                      checked={projectKeys.includes(p.key)}
                      onChange={() => setProjectKeys(toggle(projectKeys, p.key))}
                    />
                    {p.key} · {p.name}
                  </label>
                ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={includeOwn} onChange={(e) => setIncludeOwn(e.target.checked)} />
            Wysyłaj też zmiany zrobione przez tego agenta
          </label>
        </form>
      )}
    </Modal>
  );
}

function Deliveries({ hook }: { hook: WebhookDto }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['webhook-deliveries', hook.id],
    queryFn: () => api<WebhookDeliveryDto[]>(`/webhooks/${hook.id}/deliveries?limit=30`),
    refetchInterval: (query) => (query.state.data?.some((d) => d.status === 'pending') ? 2000 : 15_000),
  });
  const retry = useMutation({
    mutationFn: (deliveryId: string) =>
      api(`/webhooks/${hook.id}/deliveries/${deliveryId}/retry`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['webhook-deliveries', hook.id] }),
  });
  if (q.isPending)
    return (
      <p className="py-3 text-sub">
        <Spinner /> Ładowanie…
      </p>
    );
  if (!q.data?.length)
    return <p className="py-3 text-[13px] text-sub">Jeszcze nic nie wysłano. Użyj „Wyślij ping”.</p>;
  return (
    <div className="overflow-x-auto">
      {retry.error ? <Alert>{retry.error.message}</Alert> : null}
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th className={th}>Kiedy</th>
            <th className={th}>Zdarzenie</th>
            <th className={th}>Status</th>
            <th className={`${th} text-right`}>Próby</th>
            <th className={th}>Odpowiedź</th>
            <th className={th}>
              <span className="sr-only">Akcje</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((d) => (
            <tr key={d.id}>
              <td className={`${td} whitespace-nowrap`}>{fullFmt.format(new Date(d.createdAt))}</td>
              <td className={td}>
                {d.eventType === 'ping'
                  ? 'Ping'
                  : (EVENT_TYPE_LABELS[d.eventType as FeedEventType] ?? d.eventType)}
                {d.objectKey ? (
                  <span className="ml-1.5 font-mono text-xs text-sub">{d.objectKey}</span>
                ) : null}
              </td>
              <td className={td}>
                <DeliveryStatus d={d} />
              </td>
              <td className={`${td} text-right tabular-nums`}>{d.attempts}</td>
              <td className={`${td} max-w-xs`}>
                {d.responseStatus ? <span className="tabular-nums">HTTP {d.responseStatus}</span> : null}
                {d.durationMs !== null ? (
                  <span className="ml-1.5 text-xs text-sub">{d.durationMs} ms</span>
                ) : null}
                {d.error ? <span className="block text-xs text-red">{d.error}</span> : null}
                {d.status === 'pending' && d.nextAttemptAt ? (
                  <span className="block text-xs text-sub">
                    Następna próba {fullFmt.format(new Date(d.nextAttemptAt))}
                  </span>
                ) : null}
              </td>
              <td className={`${td} text-right`}>
                {d.status !== 'pending' ? (
                  <Button variant="subtle" disabled={retry.isPending} onClick={() => retry.mutate(d.id)}>
                    Ponów
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WebhookRow({ hook, onSecret }: { hook: WebhookDto; onSecret: (s: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['webhooks', hook.agentId] });
    qc.invalidateQueries({ queryKey: ['webhook-deliveries', hook.id] });
  };
  const ping = useMutation({
    mutationFn: () => api(`/webhooks/${hook.id}/test`, { method: 'POST' }),
    onSuccess: () => {
      setOpen(true);
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: () => api(`/webhooks/${hook.id}`, { method: 'PATCH', body: { active: !hook.active } }),
    onSuccess: refresh,
  });
  const rotate = useMutation({
    mutationFn: () => api<CreatedWebhookDto>(`/webhooks/${hook.id}/rotate-secret`, { method: 'POST' }),
    onSuccess: (r) => onSecret(r.secret),
  });
  const remove = useMutation({
    mutationFn: () => api(`/webhooks/${hook.id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
  const error = ping.error ?? toggle.error ?? rotate.error ?? remove.error;
  const events = hook.eventTypes.length
    ? hook.eventTypes.map((t) => EVENT_TYPE_LABELS[t]).join(', ')
    : 'wszystkie zmiany';
  return (
    <li className="border-b border-line py-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-mono text-[13px]">{hook.url}</span>
            {hook.active ? null : <Lozenge tone="grey">Wyłączony</Lozenge>}
          </div>
          <div className="text-xs text-sub">
            {hook.description ? `${hook.description} · ` : ''}
            {events}
            {hook.projects.length ? ` · ${hook.projects.map((p) => p.key).join(', ')}` : ''}
            {hook.includeOwn ? ' · z własnymi zmianami' : ''}
          </div>
          {hook.lastDelivery ? (
            <div className="mt-1 flex items-center gap-2 text-xs text-sub">
              Ostatnie: <DeliveryStatus d={hook.lastDelivery} /> {ago(hook.lastDelivery.at)}
            </div>
          ) : null}
          {hook.disabledReason ? <p className="mt-1 text-xs text-red">{hook.disabledReason}</p> : null}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button variant="subtle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Ukryj dziennik' : 'Dziennik'}
          </Button>
          <Button
            variant="subtle"
            busy={ping.isPending}
            disabled={!hook.active}
            onClick={() => ping.mutate()}
          >
            Wyślij ping
          </Button>
          <Button variant="subtle" busy={toggle.isPending} onClick={() => toggle.mutate()}>
            {hook.active ? 'Wyłącz' : 'Włącz'}
          </Button>
          <Button
            variant="subtle"
            busy={rotate.isPending}
            onClick={() => {
              if (window.confirm('Wygenerować nowy sekret? Stary przestanie działać od razu.'))
                rotate.mutate();
            }}
          >
            Nowy sekret
          </Button>
          <Button
            variant="subtle"
            busy={remove.isPending}
            onClick={() => {
              if (window.confirm(`Usunąć webhook ${hook.url}?`)) remove.mutate();
            }}
          >
            Usuń
          </Button>
        </div>
      </div>
      {error ? <Alert>{error.message}</Alert> : null}
      {open ? (
        <div className="mt-2">
          <Deliveries hook={hook} />
        </div>
      ) : null}
    </li>
  );
}

export function AgentWebhooks({ agentId }: { agentId: string }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['webhooks', agentId],
    queryFn: () => api<WebhookDto[]>(`/webhooks?agentId=${agentId}`),
  });
  return (
    <section aria-labelledby="hooks-h">
      <div className="flex items-center">
        <h2 id="hooks-h" className={sectionTitle}>
          Webhooki
        </h2>
        <span className="flex-1" />
        <Button className="mt-6" onClick={() => setOpen(true)} disabled={(q.data?.length ?? 0) >= 10}>
          + Nowy webhook
        </Button>
      </div>
      <p className="mb-2 text-[13px] text-sub">
        Zmiany zrobione przez ludzi trafiają do agenta w kilka sekund. Każde żądanie jest podpisane
        (HMAC-SHA256), nieudane dostarczenia są ponawiane przez ok. 24 h.
      </p>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      {q.isPending ? (
        <p className="py-3 text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : q.data?.length ? (
        <ul className="border-t border-line">
          {q.data.map((h) => (
            <WebhookRow key={h.id} hook={h} onSecret={setSecret} />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-sub">
          Brak webhooków. Agent może też odpytywać zmiany przez API lub MCP.
        </p>
      )}
      <CreateWebhookDialog agentId={agentId} open={open} onOpenChange={setOpen} />
      <Modal
        open={!!secret}
        onOpenChange={(o) => !o && setSecret(null)}
        title="Nowy sekret webhooka"
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            Gotowe
          </Button>
        }
      >
        {secret ? <SecretReveal secret={secret} kind="webhook" /> : null}
      </Modal>
    </section>
  );
}
