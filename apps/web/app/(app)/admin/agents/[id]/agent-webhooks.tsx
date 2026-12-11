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
import { Icons } from '@/components/icons';
import {
  Alert,
  AsideTitle,
  Button,
  Callout,
  ConfirmDialog,
  cx,
  DialogSection,
  Field,
  Input,
  Lozenge,
  Modal,
  RadioCards,
  Spinner,
  SummaryList,
} from '@/components/ui';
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
  const insecure = url.startsWith('http://');
  const sampleType = all ? 'task.status_changed' : (types[0] ?? 'task.created');
  const sampleProject = projectKeys[0] ?? 'WEB';
  // Ten sam kształt co WebhookPayload z @ap/shared (skrócone wartości).
  const example = JSON.stringify(
    {
      id: '01J…',
      type: sampleType,
      createdAt: '2026-12-09T10:15:02Z',
      webhookId: '01J…',
      event: {
        seq: 48213,
        type: sampleType,
        at: '2026-12-09T10:15:01Z',
        actor: { kind: 'user', name: 'Anna Nowak' },
        objectType: 'task',
        objectKey: `${sampleProject}-12`,
        project: { key: sampleProject },
        data: {},
      },
    },
    null,
    2,
  );
  const cbx = 'size-4 shrink-0 cursor-pointer accent-[var(--blue)]';
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      size={m.data ? 'lg' : 'xl'}
      tone={m.data ? 'green' : 'blue'}
      icon={m.data ? Icons.checkCircle : Icons.webhook}
      title={m.data ? 'Webhook dodany' : 'Nowy webhook'}
      description={
        m.data
          ? 'Zapisz sekret podpisu w konfiguracji odbiorcy. Potem wyślij ping, żeby sprawdzić połączenie.'
          : 'Agents Project wyśle POST z JSON na ten adres przy każdej pasującej zmianie, zwykle w ciągu kilku sekund.'
      }
      aside={
        m.data ? undefined : (
          <>
            <AsideTitle>Przykładowe żądanie</AsideTitle>
            <pre className="mb-3 overflow-x-auto rounded-lg bg-[#172b4d] px-3 py-2.5 font-mono text-[11px] leading-relaxed text-[#e6edf6]">
              {`POST ${url || 'https://…'}\nContent-Type: application/json\nX-AP-Signature: t=…,v1=…\n\n${example}`}
            </pre>
            <SummaryList
              items={[
                ['Podpis', 'HMAC-SHA256'],
                ['Limit czasu', '10 s na odpowiedź 2xx'],
                ['Ponowienia', '8 prób przez ok. 24 h'],
                ['Kolejność', 'wg numeru zdarzenia'],
              ]}
            />
          </>
        )
      }
      footerNote={m.data ? null : 'Najwyżej 10 webhooków na agenta'}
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
          <DialogSection step={1} title="Adres odbiorcy">
            <Field
              label="Adres URL *"
              error={err?.fieldErrors.url}
              hint="Na produkcji tylko https:// w sieci publicznej; adresy prywatne są blokowane."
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
                  className="font-mono text-[13px]"
                />
              )}
            </Field>
            {insecure ? (
              <Callout tone="amber">
                Adres bez TLS (http://) zadziała tylko lokalnie, nie na produkcji.
              </Callout>
            ) : null}
            <Field label="Opis" hint="Np. który serwer albo proces odbiera zdarzenia.">
              {(id, d) => (
                <Input
                  id={id}
                  value={description}
                  aria-describedby={d}
                  onChange={(e) => setDescription(e.target.value)}
                />
              )}
            </Field>
          </DialogSection>
          <DialogSection
            step={2}
            title="Zdarzenia"
            description="Agent dostaje tylko zmiany w swoim zakresie."
          >
            <RadioCards
              legend="Zdarzenia"
              hideLegend
              columns={2}
              value={all ? 'all' : 'some'}
              onChange={(v) => setAll(v === 'all')}
              options={[
                {
                  value: 'all',
                  label: 'Wszystkie zmiany',
                  description: 'Także typy zdarzeń dodane w przyszłości.',
                },
                {
                  value: 'some',
                  label: 'Wybrane typy',
                  description: 'Mniej ruchu, gdy agent reaguje tylko na część zmian.',
                },
              ]}
            />
            {!all ? (
              <fieldset className="-mt-2 mb-4 rounded-lg border border-line p-2">
                <legend className="sr-only">Typy zdarzeń</legend>
                <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                  {FEED_EVENT_TYPES.map((t) => (
                    <label
                      key={t}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[13px] hover:bg-soft"
                    >
                      <input
                        type="checkbox"
                        className={cbx}
                        checked={types.includes(t)}
                        onChange={() => setTypes(toggle(types, t))}
                      />
                      {EVENT_TYPE_LABELS[t]}
                      <span className="ml-auto font-mono text-[10px] text-sub">{t}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 px-1.5 text-xs text-sub">
                  Wybrano {types.length} z {FEED_EVENT_TYPES.length}
                </p>
              </fieldset>
            ) : null}
          </DialogSection>
          <DialogSection
            step={3}
            title="Filtry"
            description="Bez zaznaczonych projektów: cały zakres agenta."
          >
            <fieldset className="mb-4">
              <legend className="sr-only">Projekty</legend>
              <div className="flex flex-wrap gap-1.5">
                {projects.data
                  ?.filter((p) => p.status === 'active')
                  .map((p) => {
                    const on = projectKeys.includes(p.key);
                    return (
                      <label
                        key={p.key}
                        className={cx(
                          'flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] transition',
                          on ? 'border-blue bg-bluebg' : 'border-line hover:bg-soft',
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-3.5 cursor-pointer accent-[var(--blue)]"
                          checked={on}
                          onChange={() => setProjectKeys(toggle(projectKeys, p.key))}
                        />
                        <span className="font-mono text-xs text-sub">{p.key}</span> {p.name}
                      </label>
                    );
                  })}
              </div>
            </fieldset>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line px-3 py-2.5 hover:bg-soft">
              <input
                type="checkbox"
                className={`${cbx} mt-0.5`}
                checked={includeOwn}
                onChange={(e) => setIncludeOwn(e.target.checked)}
              />
              <span>
                <span className="block text-sm font-medium">
                  Wysyłaj też zmiany zrobione przez tego agenta
                </span>
                <span className="text-xs text-sub">
                  Zwykle niepotrzebne: agent wie, co sam zmienił. Uwaga na pętle, gdy reaguje na własne
                  zdarzenia.
                </span>
              </span>
            </label>
          </DialogSection>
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
      <table className="ap-stack w-full border-collapse text-[13px]">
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
              <td data-label="Kiedy" className={`${td} whitespace-nowrap`}>
                {fullFmt.format(new Date(d.createdAt))}
              </td>
              <td data-label="Zdarzenie" className={td}>
                {d.eventType === 'ping'
                  ? 'Ping'
                  : (EVENT_TYPE_LABELS[d.eventType as FeedEventType] ?? d.eventType)}
                {d.objectKey ? (
                  <span className="ml-1.5 font-mono text-xs text-sub">{d.objectKey}</span>
                ) : null}
              </td>
              <td data-label="Status" className={td}>
                <DeliveryStatus d={d} />
              </td>
              <td data-label="Próby" className={`${td} text-right tabular-nums`}>
                {d.attempts}
              </td>
              <td data-label="Odpowiedź" className={`${td} max-w-xs`}>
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
  const [confirm, setConfirm] = useState<'rotate' | 'remove' | null>(null);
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
    onSuccess: (r) => {
      setConfirm(null);
      onSecret(r.secret);
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/webhooks/${hook.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirm(null);
      refresh();
    },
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
          <Button variant="subtle" busy={rotate.isPending} onClick={() => setConfirm('rotate')}>
            Nowy sekret
          </Button>
          <Button variant="subtle" busy={remove.isPending} onClick={() => setConfirm('remove')}>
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
      <ConfirmDialog
        open={confirm === 'rotate'}
        onOpenChange={(o) => !o && setConfirm(null)}
        tone="amber"
        icon={Icons.refresh}
        title="Wygenerować nowy sekret?"
        description="Stary sekret przestanie działać od razu. Żądania podpisane nowym odbiorca odrzuci, dopóki nie zaktualizujesz jego konfiguracji."
        confirmLabel="Wygeneruj nowy sekret"
        busy={rotate.isPending}
        error={rotate.error?.message}
        onConfirm={() => rotate.mutate()}
      >
        <p className="rounded-lg border border-line bg-side px-3.5 py-3 font-mono text-[13px] break-all">
          {hook.url}
        </p>
        <p className="mt-3 text-[13px] text-sub">
          Zdarzenia, które nie dojdą w międzyczasie, ponowisz z dziennika dostarczeń.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'remove'}
        onOpenChange={(o) => !o && setConfirm(null)}
        icon={Icons.trash}
        title="Usunąć webhook?"
        description="Agent przestanie dostawać zdarzenia na ten adres. Dziennik dostarczeń zostanie usunięty."
        confirmLabel="Usuń webhook"
        irreversible
        busy={remove.isPending}
        error={remove.error?.message}
        onConfirm={() => remove.mutate()}
      >
        <div className="rounded-lg border border-line bg-side px-3.5 py-3">
          <SummaryList
            items={[
              [
                'Adres',
                <span key="url" className="font-mono text-xs break-all">
                  {hook.url}
                </span>,
              ],
              ['Zdarzenia', events],
              ['Stan', hook.active ? 'włączony' : 'wyłączony'],
              ['Ostatnie dostarczenie', hook.lastDelivery ? ago(hook.lastDelivery.at) : 'brak'],
            ]}
          />
        </div>
        {hook.active ? (
          <p className="mt-3 text-[13px] text-sub">Żeby tylko wstrzymać wysyłkę, użyj „Wyłącz”.</p>
        ) : null}
      </ConfirmDialog>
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
        size="lg"
        tone="green"
        icon={Icons.checkCircle}
        title="Nowy sekret webhooka"
        description="Stary sekret już nie działa. Zaktualizuj konfigurację odbiorcy."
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
