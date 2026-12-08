import type { Metadata } from 'next';
import { EmptyState, PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'Projekty' };

export default function Page() {
  return (
    <>
      <PageHeader crumb="Projekty" title="Projekty" />
      <EmptyState title="Projekty pojawią się w fazie 2">
        Tu będzie lista projektów z liderem, postępem i tablicą Kanban.
      </EmptyState>
    </>
  );
}
