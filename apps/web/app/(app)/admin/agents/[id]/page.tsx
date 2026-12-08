import type { Metadata } from 'next';
import { EmptyState } from '@/components/ui';
import { requireMe } from '@/lib/server';
import { AgentDetail } from './agent-detail';

export const metadata: Metadata = { title: 'Agent' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  if (me.role !== 'admin')
    return <EmptyState title="Brak uprawnień">Ta strona jest dostępna tylko dla administratorów.</EmptyState>;
  const { id } = await params;
  return <AgentDetail id={id} />;
}
