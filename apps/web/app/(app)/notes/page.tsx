import type { Metadata } from 'next';
import { EmptyState, PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'Notatki' };

export default function Page() {
  return (
    <>
      <PageHeader crumb="Wszystkie notatki" title="Notatki" />
      <EmptyState title="Notatki pojawią się w fazie 2">
        Tu będą notatki projektowe i samodzielne, z edytorem markdown i historią wersji.
      </EmptyState>
    </>
  );
}
