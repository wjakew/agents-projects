import type { Metadata } from 'next';
import { ArtifactsList } from './artifacts-list';

export const metadata: Metadata = { title: 'Artefakty' };

export default function Page() {
  return <ArtifactsList />;
}
