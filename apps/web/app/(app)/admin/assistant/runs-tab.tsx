'use client';

import {
  ASSISTANT_RUN_STATUS_LABELS,
  type AssistantAdminRunDetailDto,
  type AssistantAdminRunDto,
  type AssistantRunStatus,
  assistantToolLabel,
  objectHref,
} from '@ap/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button, cx, Lozenge, Modal, Segmented, Spinner } from '@/components/ui';
import { ago, Markdown, PersonAvatar } from '@/components/work';
import { api } from '@/lib/api';
import { Loading, num, usd } from './shared';

type Filter = 'all' | 'chat' | 'mention' | 'errors';
const FILTERS: { v: Filter; label: string }[] = [
  { v: 'all', label: 'Wszystkie' },
  { v: 'chat', label: 'Rozmowy' },
  { v: 'mention', label: 'Wzmianki' },
  { v: 'errors', label: 'Błędy' },
];
const PAGE = 50;

const TONE: Record<AssistantRunStatus, 'grey' | 'blue' | 'green' | 'amber' | 'red'> = {
  queued: 'grey',
  running: 'blue',
  awaiting_confirmation: 'amber',
  succeeded: 'green',
  failed: 'red',
  cancelled: 'grey',
};

const secs = (ms: number | null) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);

function RunDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['admin-assistant-run', id],
    queryFn: () => api<AssistantAdminRunDetailDto>(`/admin/assistant/runs/${id}`),
  });
  const r = q.data;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Szczegóły zapytania"
      description={r ? `${r.where} · ${ago(r.createdAt)}` : undefined}
      footer={
        <Button variant="subtle" onClick={onClose}>
          Zamknij
        </Button>
      }
    >
      {!r ? (
        <Loading error={q.error} />
      ) : (
        <div className="grid gap-4 text-[13px]">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {(
              [
                [
                  'Status',
                  <Lozenge key="s" tone={TONE[r.status]}>
                    {ASSISTANT_RUN_STATUS_LABELS[r.status]}
                  </Lozenge>,
                ],
                ['Model', r.model ?? '—'],
                ['Czas', secs(r.latencyMs)],
                ['Tokeny', `${num(r.usage.inputTokens)} / ${num(r.usage.outputTokens)}`],
                ['Z cache', num(r.usage.cachedTokens)],
                ['Koszt', usd(r.usage.costUsd)],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-sub">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {r.error ? <p className="rounded-md bg-redbg px-3 py-2 text-red">{r.error}</p> : null}
          <section>
            <h3 className="mb-1 text-xs font-semibold text-sub">Narzędzia ({r.toolCalls.length})</h3>
            {r.toolCalls.length ? (
              <ol className="grid gap-1">
                {r.toolCalls.map((t, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: dziennik kroków jest niezmienny, kolejność stała
                  <li key={`${t.createdAt}-${i}`} className="rounded-[3px] border border-line px-2 py-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{assistantToolLabel(t.tool)}</span>
                      <code className="text-[11px] text-sub">{t.tool}</code>
                      {t.write ? <Lozenge tone="agent">zapis</Lozenge> : null}
                      <span className="flex-1" />
                      <span className={cx('text-xs', t.status === 'ok' ? 'text-sub' : 'text-red')}>
                        {t.status} · {secs(t.durationMs)}
                      </span>
                    </div>
                    {t.summary ? <p className="text-sub">{t.summary}</p> : null}
                    {t.args != null ? (
                      <pre className="mt-1 max-h-32 overflow-auto rounded-[3px] bg-soft p-1.5 text-[11px]">
                        {JSON.stringify(t.args, null, 2)}
                      </pre>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sub">Bez wywołań narzędzi.</p>
            )}
          </section>
          {r.trigger === 'mention' ? (
            r.reply ? (
              <section>
                <h3 className="mb-1 text-xs font-semibold text-sub">Odpowiedź (publiczna)</h3>
                <div className="rounded-md border border-line px-3 py-2">
                  <Markdown>{r.reply}</Markdown>
                </div>
              </section>
            ) : null
          ) : (
            <p className="rounded-md bg-soft px-3 py-2 text-sub">
              Rozmowa jest prywatna: treść wiadomości i argumenty narzędzi widzi tylko jej właściciel.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Dziennik zapytań: kto, gdzie, status, tokeny, koszt i czas; szczegóły w oknie. */
export function AssistantRuns() {
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['admin-assistant-runs', filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: String(PAGE) });
      if (pageParam) p.set('before', pageParam);
      if (filter === 'chat' || filter === 'mention') p.set('trigger', filter);
      if (filter === 'errors') p.set('errors', 'true');
      return api<AssistantAdminRunDto[]>(`/admin/assistant/runs?${p}`);
    },
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]!.id : null),
  });
  const rows = q.data?.pages.flat() ?? [];
  return (
    <div className="grid w-full gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Rodzaj" value={filter} options={FILTERS} onChange={setFilter} />
        <span className="text-[13px] text-sub">Kliknij wiersz, żeby zobaczyć kroki i koszt.</span>
      </div>
      {q.isPending ? (
        <Loading error={q.error} />
      ) : !rows.length ? (
        <p className="rounded-md border border-dashed border-line px-6 py-12 text-center text-sub">
          Brak zapytań.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead className="bg-side text-left text-xs text-sub">
              <tr>
                <th className="px-3 py-2 font-semibold">Kiedy</th>
                <th className="px-3 py-2 font-semibold">Kto</th>
                <th className="px-3 py-2 font-semibold">Gdzie</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 text-right font-semibold">Kroki</th>
                <th className="px-3 py-2 text-right font-semibold">Tokeny</th>
                <th className="px-3 py-2 text-right font-semibold">Koszt</th>
                <th className="px-3 py-2 text-right font-semibold">Czas</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setOpen(r.id)}
                  className="cursor-pointer border-t border-line hover:bg-hover"
                >
                  <td className="px-3 py-2 whitespace-nowrap">
                    <button type="button" className="cursor-pointer text-left" onClick={() => setOpen(r.id)}>
                      {ago(r.createdAt)}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <PersonAvatar p={r.requestedBy} size={20} />
                      <span className="max-w-32 truncate">{r.requestedBy?.name ?? '—'}</span>
                    </span>
                  </td>
                  <td className="max-w-64 px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <Lozenge tone={r.trigger === 'mention' ? 'agent' : 'grey'}>
                        {r.trigger === 'mention' ? 'wzmianka' : 'rozmowa'}
                      </Lozenge>
                      {r.trigger === 'mention' && r.objectType && r.objectKey ? (
                        <Link
                          href={objectHref(r.objectType, r.objectKey)}
                          onClick={(e) => e.stopPropagation()}
                          className="truncate"
                        >
                          {r.where}
                        </Link>
                      ) : (
                        <span className="truncate text-sub">{r.where}</span>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <Lozenge tone={TONE[r.status]}>{ASSISTANT_RUN_STATUS_LABELS[r.status]}</Lozenge>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.steps}
                    {r.writes ? <span className="text-sub"> · {r.writes} zm.</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {num(r.usage.inputTokens + r.usage.outputTokens)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{usd(r.usage.costUsd)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{secs(r.latencyMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage ? (
        <div>
          <Button onClick={() => void q.fetchNextPage()} busy={q.isFetchingNextPage}>
            Pokaż starsze
          </Button>
        </div>
      ) : q.isFetching && !q.isPending ? (
        <Spinner />
      ) : null}
      {open ? <RunDetail id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
