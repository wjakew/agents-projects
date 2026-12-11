'use client';

import type { AgentAuditEntryDto, EventDto, EventPageDto } from '@ap/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { describeEvent, EventObjectLink } from '@/components/events';
import { Picker } from '@/components/picker';
import { Alert, Button, cx, Lozenge, Spinner } from '@/components/ui';
import { Person, projectOptions, useCanWrite } from '@/components/work';
import { api } from '@/lib/api';
import { useRevertEvent } from '@/lib/collab';
import { useProjects } from '@/lib/queries';
import { describeAudit, useAgent, useAgentAudit } from './agent-data';
import { Segmented } from './usage-tab';

/* Zakładka Aktywność: co agent zrobił w danych i kto zmieniał jego konfigurację. */

const PAGE = 40;
type Kind = '' | 'proposals' | 'artifacts' | 'comments';
const KINDS: [Kind, string][] = [
  ['', 'Wszystko'],
  ['proposals', 'Propozycje'],
  ['artifacts', 'Artefakty'],
  ['comments', 'Komentarze'],
];
const KIND_TYPES: Record<Exclude<Kind, ''>, string> = {
  proposals: 'proposal.created,proposal.accepted,proposal.rejected,proposal.failed',
  artifacts: 'artifact.created,artifact.updated,artifact.deleted,artifact.restored',
  comments: 'comment.created,comment.updated,comment.deleted',
};
/** Zmiany, które administrator może cofnąć (serwer i tak sprawdza, czy to jeszcze możliwe). */
const REVERTIBLE = /^(project|task|note)\.(created|updated|status_changed|assigned)$|^comment\.created$/;

const dayFmt = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
const timeFmt = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });
const fullFmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'full', timeStyle: 'medium' });

function byDay<T extends { at: string }>(items: T[]) {
  const groups: { label: string; items: T[] }[] = [];
  for (const e of items) {
    const label = dayFmt.format(new Date(e.at));
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1)!.items.push(e);
  }
  return groups;
}

/** Wartość z danych zdarzenia czytelna dla człowieka. */
function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.length ? v.map(show).join(', ') : '—';
  return Object.entries(v as Record<string, unknown>)
    .filter(([, x]) => !(Array.isArray(x) && !x.length))
    .map(([k, x]) => `${k}: ${show(x)}`)
    .join('; ');
}

function DataList({ data }: { data: Record<string, unknown> }) {
  const rows = Object.entries(data).filter(([k]) => !/Id$|^id$/.test(k) || k === 'revertOf');
  if (!rows.length) return <p className="text-[13px] text-sub">Zdarzenie nie ma dodatkowych danych.</p>;
  return (
    <dl className="grid gap-2 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-sub">{k}</dt>
          <dd className="break-words whitespace-pre-wrap">{show(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Undo({ e, reverted }: { e: EventDto; reverted: boolean }) {
  const revert = useRevertEvent();
  if (reverted || revert.isSuccess)
    return <p className="text-[13px] text-sub">{revert.data?.message ?? 'Zmiana została cofnięta.'}</p>;
  return (
    <div>
      {revert.error ? <p className="mb-2 text-[13px] text-red">{revert.error.message}</p> : null}
      <Button busy={revert.isPending} onClick={() => revert.mutate(e.seq)}>
        Cofnij tę zmianę
      </Button>
    </div>
  );
}

function Detail({
  title,
  at,
  children,
  onClose,
}: {
  title: ReactNode;
  at: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label="Szczegóły zdarzenia"
      className="min-w-0 rounded-lg border border-line px-4 py-3.5 lg:sticky lg:top-4 max-lg:order-first"
    >
      <div className="mb-1 flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold">{title}</h2>
        <button type="button" onClick={onClose} className="cursor-pointer text-xs text-blue hover:underline">
          Zamknij
        </button>
      </div>
      <p className="mb-3 text-xs text-sub first-letter:uppercase">{fullFmt.format(new Date(at))}</p>
      {children}
    </aside>
  );
}

const row = (on: boolean) =>
  cx(
    'flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-2 py-2 text-left text-[13px] hover:bg-soft',
    on && 'bg-bluebg hover:bg-bluebg',
  );

function Actions({ agentId }: { agentId: string }) {
  const [kind, setKind] = useState<Kind>('');
  const [project, setProject] = useState('');
  const [sel, setSel] = useState<number | null>(null);
  const projects = useProjects();
  const canWrite = useCanWrite();
  const feed = useInfiniteQuery({
    queryKey: ['agent-events', agentId, kind, project],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<EventPageDto>(
        `/events?actorId=${agentId}&limit=${PAGE}${kind ? `&types=${KIND_TYPES[kind]}` : ''}${
          project ? `&project=${project}` : ''
        }${pageParam ? `&before=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => (last.items.length === PAGE ? last.items.at(-1)!.seq : undefined),
    refetchInterval: 30_000,
  });
  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  const reverted = new Set(items.map((e) => Number(e.data.revertOf)).filter(Boolean));
  const current = items.find((e) => e.seq === sel) ?? null;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented label="Rodzaj" value={kind} onChange={setKind} options={KINDS} />
        <Picker
          variant="filter"
          aria-label="Projekt"
          prefix="Projekt"
          searchPlaceholder="Szukaj projektu…"
          value={project}
          onChange={setProject}
          options={[{ value: '', label: 'Wszystkie projekty' }, ...projectOptions(projects.data)]}
        />
      </div>
      {feed.error ? <Alert>{feed.error.message}</Alert> : null}
      <div className={cx('grid items-start gap-4', current && 'lg:grid-cols-[minmax(0,1fr)_340px]')}>
        <div className="min-w-0">
          {feed.isPending ? (
            <p className="py-8 text-center text-sub">
              <Spinner /> Ładowanie…
            </p>
          ) : null}
          {feed.data && !items.length ? (
            <p className="py-8 text-center text-sub">
              {kind || project
                ? 'Brak działań dla tych filtrów.'
                : 'Agent nie wprowadził jeszcze żadnych zmian.'}
            </p>
          ) : null}
          {byDay(items).map((g) => (
            <section key={g.label} className="mb-5">
              <h3 className="mb-1 text-xs font-semibold text-sub first-letter:uppercase">{g.label}</h3>
              <ol>
                {g.items.map((e) => (
                  <li key={e.seq}>
                    <button
                      type="button"
                      className={row(e.seq === sel)}
                      onClick={() => setSel(e.seq === sel ? null : e.seq)}
                    >
                      <span className="w-11 shrink-0 text-sub tabular-nums">
                        {timeFmt.format(new Date(e.at))}
                      </span>
                      <span className="min-w-0 flex-1">
                        {e.objectKey ? (
                          <span className="font-mono text-xs text-sub">{e.objectKey} </span>
                        ) : null}
                        {describeEvent(e)}
                        {e.data.revertOf ? <span className="text-sub"> · cofnięcie zmiany</span> : null}
                      </span>
                      {reverted.has(e.seq) ? <Lozenge>Cofnięte</Lozenge> : null}
                      {e.project ? <Lozenge>{e.project.key}</Lozenge> : null}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {feed.hasNextPage ? (
            <Button busy={feed.isFetchingNextPage} onClick={() => feed.fetchNextPage()}>
              Pokaż starsze
            </Button>
          ) : null}
        </div>
        {current ? (
          <Detail title={describeEvent(current)} at={current.at} onClose={() => setSel(null)}>
            <p className="mb-3 text-[13px]">
              <EventObjectLink e={current} />
              {current.project ? <span className="text-sub"> · {current.project.name}</span> : null}
            </p>
            <DataList data={current.data} />
            {canWrite && REVERTIBLE.test(current.type) && !current.data.revertOf ? (
              <div className="mt-4 border-t border-line pt-3">
                <Undo e={current} reverted={reverted.has(current.seq)} />
              </div>
            ) : null}
          </Detail>
        ) : null}
      </div>
    </>
  );
}

function ConfigLog({ agentId }: { agentId: string }) {
  const q = useAgentAudit(agentId);
  const [sel, setSel] = useState<number | null>(null);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const current: AgentAuditEntryDto | null = items.find((e) => e.seq === sel) ?? null;
  return (
    <>
      {q.error ? <Alert>{q.error.message}</Alert> : null}
      <div className={cx('grid items-start gap-4', current && 'lg:grid-cols-[minmax(0,1fr)_340px]')}>
        <div className="min-w-0">
          {q.isPending ? (
            <p className="py-8 text-center text-sub">
              <Spinner /> Ładowanie…
            </p>
          ) : null}
          {byDay(items).map((g) => (
            <section key={g.label} className="mb-5">
              <h3 className="mb-1 text-xs font-semibold text-sub first-letter:uppercase">{g.label}</h3>
              <ol>
                {g.items.map((e) => (
                  <li key={e.seq}>
                    <button
                      type="button"
                      className={row(e.seq === sel)}
                      onClick={() => setSel(e.seq === sel ? null : e.seq)}
                    >
                      <span className="w-11 shrink-0 text-sub tabular-nums">
                        {timeFmt.format(new Date(e.at))}
                      </span>
                      <span className="min-w-0 flex-1">{describeAudit(e)}</span>
                      <span className="max-w-48 min-w-0 shrink-0 max-sm:hidden">
                        <Person p={e.actor} size={20} />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {q.hasNextPage ? (
            <Button busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
              Pokaż starsze
            </Button>
          ) : null}
        </div>
        {current ? (
          <Detail title={describeAudit(current)} at={current.at} onClose={() => setSel(null)}>
            <p className="mb-3 text-[13px]">
              <Person p={current.actor} size={20} />
            </p>
            <p className="mb-1 text-xs font-semibold text-sub">Nowe wartości</p>
            <DataList data={current.data} />
          </Detail>
        ) : null}
      </div>
    </>
  );
}

export function AgentActivity() {
  const a = useAgent();
  const [view, setView] = useState<'actions' | 'config'>('actions');
  return (
    <>
      <div className="mb-3">
        <Segmented
          label="Widok"
          value={view}
          onChange={setView}
          options={[
            ['actions', 'Działania agenta'],
            ['config', 'Zmiany konfiguracji'],
          ]}
        />
      </div>
      {view === 'actions' ? <Actions agentId={a.id} /> : <ConfigLog agentId={a.id} />}
    </>
  );
}
