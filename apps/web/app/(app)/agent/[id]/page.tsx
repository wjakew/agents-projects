import type { Metadata } from 'next';
import { AgentView } from '@/components/assistant/agent-view';

export const metadata: Metadata = { title: 'Agent' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AgentView id={decodeURIComponent(id)} />;
}
