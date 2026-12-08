import type { Metadata } from 'next';
import { TrashView } from './trash-view';

export const metadata: Metadata = { title: 'Kosz' };

export default function Page() {
  return <TrashView />;
}
