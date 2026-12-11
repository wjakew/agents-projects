'use client';

import Link from 'next/link';
import { DiagramEditor } from '@/components/diagram/editor';
import { Alert, Spinner } from '@/components/ui';
import { useDiagram } from '@/lib/diagrams';

export function DiagramView({ diagramKey }: { diagramKey: string }) {
  const q = useDiagram(diagramKey);
  if (q.isPending)
    return (
      <p className="flex items-center gap-2 p-6 text-sub">
        <Spinner /> Ładowanie diagramu…
      </p>
    );
  if (q.error)
    return (
      <div className="space-y-3 p-6">
        <Alert>{q.error.message}</Alert>
        <Link href="/diagrams" className="text-blue hover:underline">
          Wróć do listy diagramów
        </Link>
      </div>
    );
  return <DiagramEditor key={q.data.key} diagram={q.data} />;
}
