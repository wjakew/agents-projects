import type { Metadata } from 'next';
import { EmptyState, PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'Zadania' };

export default function Page() {
  return (
    <>
      <PageHeader crumb="Wszystkie zadania" title="Zadania" />
      <EmptyState title="Zadania pojawią się w fazie 2">
        Tu będzie lista zadań, także tych bez projektu, z filtrami po projekcie, osobie i statusie.
      </EmptyState>
    </>
  );
}
