import type { Metadata } from 'next';
import { ProjectsList } from './projects-list';

export const metadata: Metadata = { title: 'Projekty' };

export default function Page() {
  return <ProjectsList />;
}
