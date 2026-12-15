import type { ReactNode } from 'react';
import { EmptyState } from '@/components/ui';
import { requireMe } from '@/lib/server';
import { MobileAppShell } from './app-shell';

export default async function Layout({ children }: { children: ReactNode }) {
  const me = await requireMe();
  if (me.role !== 'admin')
    return <EmptyState title="Brak uprawnień">Ta strona jest dostępna tylko dla administratorów.</EmptyState>;
  return <MobileAppShell>{children}</MobileAppShell>;
}
