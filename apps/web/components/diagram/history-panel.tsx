'use client';

import {
  type DiagramDiffView,
  type DiagramDoc,
  type DiagramWriteDto,
  describeDiagramChanges,
  diagramDiffView,
  diffDiagrams,
  emptyDiagram,
  type RevisionDto,
} from '@ap/shared';
import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useRevertEvent, useRevisions } from '@/lib/collab';
import { Alert, Button, Lozenge, plural, Spinner } from '../ui';
import { ago, PersonAvatar } from '../work';

/** Podgląd wersji z historii na płótnie (tylko do odczytu). */
export type HistoryPreview = {
  revId: number;
  current: boolean;
  label: string;
  view: DiagramDiffView;
};

type Row = { rev: RevisionDto; doc: DiagramDoc; prev: DiagramDoc | null; summary: string };

function rowsOf(revs: RevisionDto[]): Row[] {
  const docs = revs.map((r) => {
    try {
      return JSON.parse(r.content) as DiagramDoc;
    } catch {
      return emptyDiagram();
    }
  });
  return revs.map((rev, i) => {
    const doc = docs[i]!;
    const prev = docs[i + 1] ?? null;
    return {
      rev,
      doc,
      prev,
      summary: prev
        ? describeDiagramChanges(diffDiagrams(prev, doc))
        : `pierwsza wersja · ${plural(doc.nodes.length, ['węzeł', 'węzły', 'węzłów'])}, ${plural(doc.edges.length, ['połączenie', 'połączenia', 'połączeń'])}`,
    };
  });
}

/**
 * Zakładka „Historia”: wersje diagramu (każde wywołanie agenta osobno, edycje człowieka w sesjach
 * po 10 min). Podgląd zmian na płótnie, cofnięcie zmiany agenta i przywrócenie wersji.
 */
export function HistoryPanel({
  diagramKey,
  canEdit,
  preview,
  onPreview,
  onChanged,
  flush,
}: {
  diagramKey: string;
  canEdit: boolean;
  preview: HistoryPreview | null;
  onPreview: (p: HistoryPreview | null) => void;
  /** Po cofnięciu albo przywróceniu: edytor wczytuje nową wersję. */
  onChanged: (dto?: DiagramWriteDto) => Promise<void> | void;
  flush: () => Promise<void>;
}) {
  const revs = useRevisions('diagram', diagramKey, true);
  const rows = useMemo(() => rowsOf(revs.data ?? []), [revs.data]);
  const revert = useRevertEvent();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const restore = useMutation({
    mutationFn: async (id: number) => {
      await flush();
      return api<DiagramWriteDto>(`/diagrams/${diagramKey}/revisions/${id}/restore`, { method: 'POST' });
    },
    onSuccess: async (dto) => {
      onPreview(null);
      await onChanged(dto);
      setNotice('Przywrócono wersję jako nową wersję diagramu.');
      void revs.refetch();
    },
    onError: (e) => setError(e.message),
  });

  if (revs.isPending)
    return (
      <p className="flex items-center gap-2 p-4 text-[13px] text-sub">
        <Spinner /> Ładowanie historii…
      </p>
    );
  if (revs.error)
    return (
      <div className="p-4">
        <Alert>{revs.error.message}</Alert>
      </div>
    );

  const show = (r: Row) =>
    onPreview(
      preview?.revId === r.rev.id
        ? null
        : {
            revId: r.rev.id,
            current: r.rev.current,
            label: `${r.rev.actor?.name ?? 'Nieznany autor'} · ${ago(r.rev.createdAt)}`,
            view: diagramDiffView(r.prev ?? emptyDiagram(), r.doc),
          },
    );

  return (
    <div className="px-4 py-2">
      {error ? (
        <div className="my-2">
          <Alert>{error}</Alert>
        </div>
      ) : null}
      {notice ? <p className="my-2 rounded bg-greenbg px-2 py-1.5 text-[13px] text-green">{notice}</p> : null}
      <ol aria-label="Wersje diagramu">
        {rows.map((r) => {
          const agent = r.rev.actor?.kind === 'agent';
          const open = preview?.revId === r.rev.id;
          return (
            <li
              key={r.rev.id}
              className={`flex gap-2.5 border-b border-line py-2.5 ${open ? '-mx-4 bg-soft px-4' : ''}`}
            >
              <PersonAvatar p={r.rev.actor} size={24} />
              <div className="min-w-0 flex-1 text-[13px]">
                <p className="flex flex-wrap items-center gap-x-1.5">
                  <b className="font-semibold">{r.rev.actor?.name ?? 'Nieznany autor'}</b>
                  {agent ? <Lozenge tone="agent">Agent</Lozenge> : null}
                  {r.rev.current ? <Lozenge tone="blue">Obecna</Lozenge> : null}
                </p>
                <p className="text-xs text-sub">{ago(r.rev.createdAt)}</p>
                <p className="mt-0.5">{r.summary}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Button className="h-7 px-2 text-[12px]" onClick={() => show(r)} aria-pressed={open}>
                    {open ? 'Ukryj zmiany' : 'Pokaż zmiany'}
                  </Button>
                  {canEdit && agent && r.rev.eventSeq !== null ? (
                    <Button
                      className="h-7 px-2 text-[12px]"
                      variant="subtle"
                      busy={revert.isPending && revert.variables === r.rev.eventSeq}
                      onClick={async () => {
                        setError(null);
                        setNotice(null);
                        await flush();
                        revert.mutate(r.rev.eventSeq!, {
                          onSuccess: async (res) => {
                            onPreview(null);
                            await onChanged();
                            setNotice(res.message);
                            void revs.refetch();
                          },
                          onError: (e) => setError(e.message),
                        });
                      }}
                    >
                      Cofnij
                    </Button>
                  ) : null}
                  {canEdit && !r.rev.current ? (
                    <Button
                      className="h-7 px-2 text-[12px]"
                      variant="subtle"
                      busy={restore.isPending && restore.variables === r.rev.id}
                      onClick={() => {
                        setError(null);
                        setNotice(null);
                        restore.mutate(r.rev.id);
                      }}
                    >
                      Przywróć
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-[11px] leading-relaxed text-sub">
        Twoje edycje z 10 minut tworzą jedną wersję; każde wywołanie agenta to osobna wersja. „Cofnij” działa,
        gdy nikt później nie zmienił diagramu.
      </p>
    </div>
  );
}
