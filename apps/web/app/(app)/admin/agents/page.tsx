import type { Metadata } from 'next';
import { EmptyState, PageHeader } from '@/components/ui';
import { requireMe } from '@/lib/server';

export const metadata: Metadata = { title: 'Agenci i klucze API' };

export default async function Page() {
  const me = await requireMe();
  if (me.role !== 'admin')
    return <EmptyState title="Brak uprawnień">Ta strona jest dostępna tylko dla administratorów.</EmptyState>;
  return (
    <>
      <PageHeader crumb="Administracja" title="Agenci i klucze API" />
      <EmptyState title="Agenci pojawią się w fazie 3">
        Tu utworzysz tożsamość agenta (np. Hermes), nadasz mu uprawnienia do typów obiektów i projektów oraz
        wygenerujesz klucz API.
      </EmptyState>
    </>
  );
}
