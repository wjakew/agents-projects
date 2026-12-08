import type { Metadata } from 'next';
import { NotesView } from './notes-view';

export const metadata: Metadata = { title: 'Notatki' };

export default function Page() {
  return <NotesView />;
}
