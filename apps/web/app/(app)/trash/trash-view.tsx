'use client';

import { TRASH_RETENTION_DAYS, type TrashType } from '@ap/shared';
import { useState } from 'react';
import { Alert, Button, EmptyState, Lozenge, PageHeader, Spinner } from '@/components/ui';
import { ago, Person, useCanWrite } from '@/components/work';
import { useRestore, useTrash } from '@/lib/queries';

const TYPE: Record<TrashType, string> = {
  project: 'Projekt',
  task: 'Zadanie',
  note: 'Notatka',
  diagram: 'Diagram',
  artifact: 'Artefakt',
  attachment: 'Plik',
};
const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2.5 align-middle';
const fmt = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium' });

export function TrashView() {
  const trash = useTrash();
  const restore = useRestore();
  const canWrite = useCanWrite();
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      <PageHeader crumb="Kosz" title="Kosz" />
      <p className="mb-4 text-sub">
        Usunięte projekty, zadania, notatki i pliki są tu przez {TRASH_RETENTION_DAYS} dni. Przywrócić może
        autor, lider projektu albo administrator.
      </p>
      {restore.error ? <Alert>{restore.error.message}</Alert> : null}
      {done ? <Alert tone="green">Przywrócono: {done}</Alert> : null}
      {trash.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : !trash.data?.length ? (
        <EmptyState title="Kosz jest pusty">Usunięte obiekty pojawią się tutaj.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="ap-stack w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Typ</th>
                <th className={th}>Nazwa</th>
                <th className={th}>Usunął(ęła)</th>
                <th className={th}>Kiedy</th>
                <th className={th}>Usunięcie na stałe</th>
                <th className={th}>
                  <span className="sr-only">Akcje</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {trash.data.map((i) => (
                <tr key={`${i.type}-${i.id}`} className="hover:bg-soft">
                  <td className={td} data-label="Typ">
                    <Lozenge>{TYPE[i.type]}</Lozenge>
                  </td>
                  <td className={`${td} max-md:font-medium`}>
                    {i.key ? <span className="mr-2 text-xs font-medium text-sub">{i.key}</span> : null}
                    {i.title}
                  </td>
                  <td className={td} data-label="Usunął(ęła)">
                    <Person p={i.deletedBy} size={22} />
                  </td>
                  <td className={`${td} whitespace-nowrap`} data-label="Kiedy">
                    {ago(i.deletedAt)}
                  </td>
                  <td className={`${td} whitespace-nowrap text-sub`} data-label="Usunięcie na stałe">
                    {fmt.format(new Date(i.purgeAt))}
                  </td>
                  <td className={`${td} text-right`}>
                    {canWrite ? (
                      <Button
                        variant="subtle"
                        disabled={restore.isPending}
                        onClick={() => {
                          setDone(null);
                          restore.mutate(
                            { type: i.type, id: i.id },
                            { onSuccess: () => setDone(i.key ?? i.title) },
                          );
                        }}
                      >
                        Przywróć
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
