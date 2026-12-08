import type { Metadata } from 'next';
import { EmptyState } from '@/components/ui';
import { requireMe } from '@/lib/server';
import { UsersAdmin } from './users-admin';

export const metadata: Metadata = { title: 'Użytkownicy' };

export default async function Page() {
  const me = await requireMe();
  if (me.role !== 'admin')
    return <EmptyState title="Brak uprawnień">Ta strona jest dostępna tylko dla administratorów.</EmptyState>;
  return <UsersAdmin meId={me.id} />;
}
