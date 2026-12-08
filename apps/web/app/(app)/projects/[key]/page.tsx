import type { Metadata } from 'next';
import { ProjectView } from './project-view';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  return { title: (await params).key.toUpperCase() };
}

export default async function Page({ params }: { params: Promise<{ key: string }> }) {
  return <ProjectView projectKey={(await params).key.toUpperCase()} />;
}
