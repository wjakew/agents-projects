import type { Metadata } from 'next';
import { DiagramView } from './diagram-view';

export const metadata: Metadata = { title: 'Diagram' };

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <DiagramView diagramKey={key.toUpperCase()} />;
}
