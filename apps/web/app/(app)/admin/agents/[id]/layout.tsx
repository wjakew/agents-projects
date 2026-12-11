import type { ReactNode } from 'react';
import { EmptyState } from '@/components/ui';
import { requireMe } from '@/lib/server';
import { AgentShell } from './agent-shell';

export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const me = await requireMe();
  if (me.role !== 'admin')
    return <EmptyState title="Brak uprawnień">Ta strona jest dostępna tylko dla administratorów.</EmptyState>;
  const { id } = await params;
  return <AgentShell id={id}>{children}</AgentShell>;
}
