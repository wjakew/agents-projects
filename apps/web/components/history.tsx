'use client';

import type { RevisionObject } from '@ap/shared';
import { useEffect, useState } from 'react';
import { useRestoreRevision, useRevisions } from '@/lib/collab';
import { Alert, Button, cx, Lozenge, Modal, Spinner } from './ui';
import { ago, Markdown, PersonAvatar, useCanWrite } from './work';

const LABEL: Record<RevisionObject, string> = {
  task: 'opisu zadania',
  note: 'notatki',
  project: 'opisu projektu',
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
  useEffect(() => {
    if (selected === null && list.data?.length) setSelected(list.data[0]!.id);
  }, [list.data, selected]);
  const rev = list.data?.find((r) => r.id === selected);
  const [done, setDone] = useState(false);
  return (
    <Modal
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={`Historia ${LABEL[type]} ${objectKey}`}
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
              Przywróć tę wersję
            </Button>
          ) : null}
        </>
      }
    >
      {restore.error ? <Alert>{restore.error.message}</Alert> : null}
      {done && !restore.error ? (
        <Alert tone="green">Przywrócono wybraną wersję. Poprzedni stan został zapisany w historii.</Alert>
      ) : null}
      {list.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie historii…
        </p>
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : !list.data.length ? (
        <p className="text-sub">
          Brak zapisanych wersji. Historia powstaje przy każdej zmianie tytułu lub treści.
        </p>
      ) : (
        <div className="grid min-h-[360px] grid-cols-1 gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
          <ol aria-label="Wersje" className="max-h-[60vh] overflow-auto border-line md:border-r md:pr-2">
            {list.data.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  aria-current={r.id === selected ? 'true' : undefined}
                  onClick={() => setSelected(r.id)}
                  className={cx(
                    'flex w-full cursor-pointer items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[13px]',
                    r.id === selected ? 'bg-bluebg' : 'hover:bg-hover',
                  )}
                >
                  <PersonAvatar p={r.actor} size={20} />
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
              <h3 className="mb-2 text-lg font-semibold">{rev.title}</h3>
              <div className="max-h-[52vh] overflow-auto rounded border border-line p-3">
                <Markdown empty="Pusta treść.">{rev.content}</Markdown>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
