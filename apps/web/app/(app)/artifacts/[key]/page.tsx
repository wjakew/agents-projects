import type { Metadata } from 'next';
import { ArtifactView } from './artifact-view';

export const metadata: Metadata = { title: 'Artefakt' };

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <ArtifactView artifactKey={key.toUpperCase()} />;
}
