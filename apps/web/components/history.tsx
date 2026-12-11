'use client';

import type { RevisionObject } from '@ap/shared';
import { useEffect, useState } from 'react';
import { useRestoreRevision, useRevisions } from '@/lib/collab';
import { Icons } from './icons';
import { Alert, Button, Callout, cx, EmptyState, Lozenge, Modal, plural, Spinner } from './ui';
import { ago, Markdown, PersonAvatar, useCanWrite } from './work';

const LABEL: Record<RevisionObject, string> = {
  task: 'opisu zadania',
  note: 'notatki',
  project: 'opisu projektu',
  diagram: 'diagramu',
};

/** Przycisk „Historia” z oknem wersji tytułu i treści (opis zadania, notatka, opis projektu). */
export function HistoryButton({
  type,
  objectKey,
  className,
}: {
  type: RevisionObject;
  objectKey: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="subtle" className={className ?? 'h-7'} onClick={() => setOpen(true)}>
        Historia
      </Button>
      {open ? <HistoryDialog type={type} objectKey={objectKey} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

/** Różnica linia po linii (LCS); treści są krótkie, więc wystarcza O(n·m). */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  if (n * m > 400_000)
    return [
      ...a.map((t) => ({ kind: 'del' as const, text: t })),
      ...b.map((t) => ({ kind: 'add' as const, text: t })),
    ];
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let x = n - 1; x >= 0; x--)
    for (let y = m - 1; y >= 0; y--)
      lcs[x]![y] = a[x] === b[y] ? lcs[x + 1]![y + 1]! + 1 : Math.max(lcs[x + 1]![y]!, lcs[x]![y + 1]!);
  const out: DiffLine[] = [];
  let x = 0;
  let y = 0;
  while (x < n && y < m) {
    if (a[x] === b[y]) {
      out.push({ kind: 'same', text: a[x]! });
      x++;
      y++;
    } else if (lcs[x + 1]![y]! >= lcs[x]![y + 1]!) out.push({ kind: 'del', text: a[x++]! });
    else out.push({ kind: 'add', text: b[y++]! });
  }
  while (x < n) out.push({ kind: 'del', text: a[x++]! });
  while (y < m) out.push({ kind: 'add', text: b[y++]! });
  return out;
}

function Diff({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after);
  const added = lines.filter((l) => l.kind === 'add').length;
  const removed = lines.filter((l) => l.kind === 'del').length;
  if (!added && !removed)
    return <p className="text-sm text-sub">Treść bez zmian (zmienił się tylko tytuł).</p>;
  return (
    <>
      <p className="mb-2 text-xs text-sub">
        <span className="font-semibold text-green">+{added}</span> ·{' '}
        <span className="font-semibold text-red">−{removed}</span> linii względem poprzedniej wersji
      </p>
      <div className="overflow-auto rounded-lg border border-line font-mono text-[12.5px] leading-relaxed">
        {lines.map((l, n) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: linie różnicy nie mają stabilnego id
            key={n}
            className={cx(
              'flex gap-2 px-2 whitespace-pre-wrap',
              l.kind === 'add' && 'bg-greenbg',
              l.kind === 'del' && 'bg-redbg',
            )}
          >
            <span
              aria-hidden
              className={cx(
                'w-3 shrink-0 select-none',
                l.kind === 'add' ? 'text-green' : l.kind === 'del' ? 'text-red' : 'text-sub',
              )}
            >
              {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
            </span>
            <span className="min-w-0 break-words">
              {l.kind !== 'same' ? (
                <span className="sr-only">{l.kind === 'add' ? 'Dodano: ' : 'Usunięto: '}</span>
              ) : null}
              {l.text || ' '}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function HistoryDialog({
  type,
  objectKey,
  onClose,
}: {
  type: RevisionObject;
  objectKey: string;
  onClose: () => void;
}) {
  const canWrite = useCanWrite();
  const list = useRevisions(type, objectKey, true);
  const restore = useRestoreRevision(type, objectKey);
  const [selected, setSelected] = useState<number | null>(null);
  const [view, setView] = useState<'content' | 'diff'>('content');
  useEffect(() => {
    if (selected === null && list.data?.length) setSelected(list.data[0]!.id);
  }, [list.data, selected]);
  const idx = list.data?.findIndex((r) => r.id === selected) ?? -1;
  const rev = idx >= 0 ? list.data![idx] : undefined;
  // Lista jest od najnowszej, więc poprzednia wersja to następny element.
  const prev = idx >= 0 ? list.data![idx + 1] : undefined;
  const [done, setDone] = useState(false);
  const authors = new Set(list.data?.map((r) => r.actor?.id ?? 'start')).size;
  const agentEdits = list.data?.filter((r) => r.actor?.kind === 'agent').length ?? 0;
  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      icon={Icons.clock}
      title={`Historia ${LABEL[type]} ${objectKey}`}
      description={
        list.data?.length
          ? `${plural(list.data.length, ['wersja', 'wersje', 'wersji'])} · ${plural(authors, ['autor', 'autorów', 'autorów'])}${agentEdits ? ` · ${agentEdits} od agentów` : ''}. Wersja powstaje przy każdej zmianie tytułu lub treści.`
          : 'Wersja powstaje przy każdej zmianie tytułu lub treści.'
      }
      footerNote={
        rev && !rev.current
          ? 'Przywrócenie zapisze nową wersję; obecny stan zostanie w historii'
          : rev
            ? 'To jest bieżąca wersja'
            : null
      }
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>
            Zamknij
          </Button>
          {canWrite && rev && !rev.current ? (
            <Button
              variant="primary"
              busy={restore.isPending}
              onClick={() => restore.mutate(rev.id, { onSuccess: () => setDone(true) })}
            >
              {Icons.refresh} Przywróć tę wersję
            </Button>
          ) : null}
        </>
      }
    >
      {restore.error ? <Alert>{restore.error.message}</Alert> : null}
      {done && !restore.error ? (
        <Callout tone="green" live title="Przywrócono wybraną wersję">
          Poprzedni stan został zapisany w historii.
        </Callout>
      ) : null}
      {list.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie historii…
        </p>
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : !list.data.length ? (
        <EmptyState title="Brak zapisanych wersji">
          Historia powstaje przy każdej zmianie tytułu lub treści.
        </EmptyState>
      ) : (
        <div className="grid min-h-[380px] grid-cols-1 gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
          <ol
            aria-label="Wersje"
            className="relative max-h-[60vh] overflow-auto md:border-r md:border-line md:pr-3"
          >
            {list.data.map((r, n) => (
              <li key={r.id} className="relative pl-5">
                <span
                  aria-hidden
                  className={cx(
                    'absolute top-0 left-[6px] w-0.5 bg-line',
                    n === list.data.length - 1 ? 'h-4' : 'h-full',
                    n === 0 && 'top-4',
                  )}
                />
                <span
                  aria-hidden
                  className={cx(
                    'absolute top-3.5 left-[2px] size-2.5 rounded-full border-2 border-bg',
                    r.current ? 'bg-green' : r.actor?.kind === 'agent' ? 'bg-agent' : 'bg-sub',
                  )}
                />
                <button
                  type="button"
                  aria-current={r.id === selected ? 'true' : undefined}
                  onClick={() => setSelected(r.id)}
                  className={cx(
                    'mb-0.5 flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition',
                    r.id === selected ? 'bg-bluebg shadow-[inset_0_0_0_1px_var(--blue)]' : 'hover:bg-hover',
                  )}
                >
                  <PersonAvatar p={r.actor} size={22} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.actor?.name ?? 'Stan początkowy'}</span>
                    <span className="block text-xs text-sub">
                      {new Date(r.createdAt).toLocaleString('pl-PL', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {ago(r.createdAt)}
                    </span>
                  </span>
                  {r.current ? <Lozenge tone="green">Bieżąca</Lozenge> : null}
                  {r.actor?.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
                </button>
              </li>
            ))}
          </ol>
          {rev ? (
            <div className="min-w-0">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 flex-1 text-lg font-semibold break-words">{rev.title}</h3>
                <div className="flex rounded-lg bg-soft p-0.5" role="tablist" aria-label="Widok wersji">
                  {(
                    [
                      ['content', 'Treść'],
                      ['diff', 'Zmiany'],
                    ] as const
                  ).map(([v, l]) => (
                    <button
                      key={v}
                      type="button"
                      role="tab"
                      aria-selected={view === v}
                      disabled={v === 'diff' && !prev}
                      onClick={() => setView(v)}
                      className={cx(
                        'cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
                        view === v ? 'bg-bg shadow-sm' : 'text-sub hover:text-ink',
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              {prev && prev.title !== rev.title ? (
                <p className="mb-2 text-xs text-sub">
                  Tytuł zmieniony z „<span className="text-ink">{prev.title}</span>”
                </p>
              ) : null}
              <div role="tabpanel" className="max-h-[52vh] overflow-auto">
                {view === 'diff' && prev ? (
                  <Diff before={prev.content} after={rev.content} />
                ) : (
                  <div className="rounded-lg border border-line p-4">
                    <Markdown empty="Pusta treść.">{rev.content}</Markdown>
                  </div>
                )}
              </div>
              {!prev ? <p className="mt-2 text-xs text-sub">To najstarsza zapisana wersja.</p> : null}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
