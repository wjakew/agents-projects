'use client';

import type { EventDto, EventPageDto } from '@ap/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useOpenTask } from '@/components/task-ui';
import { Alert, Button, cx, PageHeader, Spinner } from '@/components/ui';
import { Person, useCanWrite } from '@/components/work';
import { api } from '@/lib/api';
import { useRevertEvent } from '@/lib/collab';

type ActorFilter = '' | 'humans' | 'agents';
const FILTERS: { v: ActorFilter; label: string }[] = [
  { v: '', label: 'Wszyscy' },
  { v: 'humans', label: 'Ludzie' },
  { v: 'agents', label: 'Agenci' },
];
const PAGE = 50;

const FIELD_LABELS: Record<string, string> = {
  title: 'tytuł',
  name: 'nazwa',
  description: 'opis',
  body: 'treść',
  priority: 'priorytet',
  dueDate: 'termin',
  projectId: 'projekt',
  leadId: 'lider',
  members: 'członkowie',
  status: 'status',
  pinned: 'przypięcie',
  assigneeId: 'osoba',
};
const OBJECT: Record<EventDto['objectType'], string> = {
  project: 'Projekt',
  task: 'Zadanie',
  note: 'Notatka',
  diagram: 'Diagram',
};
const RESTORED: Record<EventDto['objectType'], string> = {
  project: 'Projekt przywrócony z kosza',
  task: 'Zadanie przywrócone z kosza',
  note: 'Notatka przywrócona z kosza',
  diagram: 'Diagram przywrócony z kosza',
};
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const q = (s: string) => (s ? ` „${s}”` : '');

/** Opis zdarzenia bez czasownika w osobie: nie zgadujemy rodzaju gramatycznego autora. */
function describe(e: EventDto): string {
  const d = e.data;
  const key = e.objectKey ?? '';
  const changed = Object.keys(d)
    .filter((k) => k in FIELD_LABELS)
    .map((k) => FIELD_LABELS[k]);
  switch (e.type) {
    case 'project.created':
      return `Nowy projekt${q(str(d.name))}`;
    case 'project.updated':
      return changed.length ? `Zmiana w projekcie: ${changed.join(', ')}` : 'Zmiana w projekcie';
    case 'task.created':
      return `Nowe zadanie${q(str(d.title))}`;
    case 'task.status_changed':
      return `Status: ${str(d.statusLabel) || 'zmieniony'}`;
    case 'task.assigned':
      return 'Zmiana osoby przypisanej';
    case 'task.updated':
      return changed.length ? `Edycja: ${changed.join(', ')}` : 'Edycja zadania';
    case 'note.created':
      return `Nowa notatka${q(str(d.title))}`;
    case 'note.updated':
      return changed.length ? `Edycja notatki: ${changed.join(', ')}` : 'Edycja notatki';
    case 'comment.created':
      return `Komentarz${q(str(d.excerpt))}`;
    case 'comment.updated':
      return `Edycja komentarza${q(str(d.excerpt))}`;
    case 'comment.deleted':
      return 'Usunięty komentarz';
    case 'proposal.created':
      return `Propozycja zmiany${q(str(d.summary))}`;
    case 'proposal.accepted':
      return `Zaakceptowana propozycja${q(str(d.summary))}`;
    case 'proposal.rejected':
      return `Odrzucona propozycja${q(str(d.summary))}`;
    case 'proposal.failed':
      return `Nieudana propozycja${q(str(d.summary))}`;
    case 'attachment.added':
      return `Dodany plik${q(str(d.fileName))}`;
    case 'attachment.deleted':
      return `Plik${q(str(d.fileName))} w koszu`;
    default:
      if (e.type.endsWith('.deleted')) return `${OBJECT[e.objectType]} w koszu${q(str(d.title ?? d.name))}`;
      if (e.type.endsWith('.restored')) return RESTORED[e.objectType];
      return key ? `Zmiana ${key}` : e.type;
  }
}

function ObjectLink({ e }: { e: EventDto }) {
  const openTask = useOpenTask();
  const key = e.objectKey;
  if (!key) return null;
  const cls = 'font-mono text-[13px] text-blue hover:underline';
  if (e.type.endsWith('.deleted') && !e.type.startsWith('attachment.'))
    return <span className="font-mono text-[13px] text-sub">{key}</span>;
  if (e.objectType === 'task')
    return (
      <button type="button" className={cx(cls, 'cursor-pointer')} onClick={() => openTask(key)}>
        {key}
      </button>
    );
  return (
    <Link className={cls} href={e.objectType === 'project' ? `/projects/${key}` : `/notes?note=${key}`}>
      {key}
    </Link>
  );
}

/** Zdarzenia agenta, które można cofnąć (serwer i tak sprawdza, czy to jeszcze możliwe). */
const REVERTIBLE = /^(project|task|note)\.(created|updated|status_changed|assigned)$|^comment\.created$/;

function Undo({ e, reverted }: { e: EventDto; reverted: boolean }) {
  const revert = useRevertEvent();
  if (reverted || revert.isSuccess)
    return <span className="text-xs text-sub">{revert.data?.message ?? 'Cofnięto'}</span>;
  return (
    <span className="flex items-center gap-2">
      {revert.error ? <span className="text-xs text-red">{revert.error.message}</span> : null}
      <Button
        variant="subtle"
        className="h-7 text-[13px]"
        busy={revert.isPending}
        onClick={() => revert.mutate(e.seq)}
        aria-label={`Cofnij zmianę agenta ${e.actor?.name ?? ''} ${e.objectKey ?? ''}`.trim()}
      >
        Cofnij
      </Button>
    </span>
  );
}

const day = new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
const time = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });

export function ActivityView() {
  const [actor, setActor] = useState<ActorFilter>('');
  const feed = useInfiniteQuery({
    queryKey: ['events', actor],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<EventPageDto>(
        `/events?limit=${PAGE}${actor ? `&actor=${actor}` : ''}${pageParam ? `&before=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) =>
      last.items.length === PAGE ? last.items[last.items.length - 1]!.seq : undefined,
    refetchInterval: 30_000,
  });
  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  const canWrite = useCanWrite();
  const reverted = new Set(items.map((e) => Number(e.data.revertOf)).filter(Boolean));
  const groups: { label: string; items: EventDto[] }[] = [];
  for (const e of items) {
    const label = day.format(new Date(e.at));
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1)!.items.push(e);
  }

  return (
    <>
      <PageHeader crumb="Aktywność" title="Aktywność" />
      <fieldset className="mb-4 inline-flex rounded-[3px] bg-soft p-0.5">
        <legend className="sr-only">Kto</legend>
        {FILTERS.map((f) => (
          <button
            key={f.v}
            type="button"
            aria-pressed={actor === f.v}
            onClick={() => setActor(f.v)}
            className={cx(
              'h-7 cursor-pointer rounded-[3px] px-3 font-medium',
              actor === f.v ? 'bg-bg text-blue shadow-sm' : 'text-sub hover:text-ink',
            )}
          >
            {f.label}
          </button>
        ))}
      </fieldset>
      {feed.error ? <Alert>{feed.error.message}</Alert> : null}
      {feed.isPending ? (
        <p className="py-8 text-center text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : null}
      {feed.data && !items.length ? (
        <p className="py-8 text-center text-sub">
          {actor === 'agents' ? 'Agenci nie wprowadzili jeszcze żadnych zmian.' : 'Brak zdarzeń.'}
        </p>
      ) : null}
      {groups.map((g) => (
        <section key={g.label} className="mb-6">
          <h2 className="mb-1 text-xs font-semibold text-sub first-letter:uppercase">{g.label}</h2>
          <ol className="max-w-3xl">
            {g.items.map((e) => (
              <li
                key={e.seq}
                className={cx(
                  'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2',
                  e.actor?.kind === 'agent' && 'bg-agentbg/40',
                )}
              >
                <span
                  className="w-11 shrink-0 text-[13px] text-sub tabular-nums"
                  title={new Date(e.at).toLocaleString('pl-PL')}
                >
                  {time.format(new Date(e.at))}
                </span>
                <span className="w-48 min-w-0 shrink-0">
                  <Person p={e.actor} size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <ObjectLink e={e} /> <span>{describe(e)}</span>
                  {e.project && e.objectType !== 'project' ? (
                    <span className="text-[13px] text-sub"> · {e.project.name}</span>
                  ) : null}
                  {e.data.revertOf ? <span className="text-[13px] text-sub"> · cofnięcie zmiany</span> : null}
                </span>
                {canWrite && e.actor?.kind === 'agent' && REVERTIBLE.test(e.type) && !e.data.revertOf ? (
                  <Undo e={e} reverted={reverted.has(e.seq)} />
                ) : null}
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
    </>
  );
}
