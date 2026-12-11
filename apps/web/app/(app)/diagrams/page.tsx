import type { Metadata } from 'next';
import { DiagramsList } from './diagrams-list';

export const metadata: Metadata = { title: 'Diagramy' };

export default function Page() {
  return <DiagramsList />;
}
