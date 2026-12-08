import type { Metadata } from 'next';
import { EmptyState, PageHeader } from '@/components/ui';

export const metadata: Metadata = { title: 'Aktywność' };

export default function Page() {
  return (
    <>
      <PageHeader crumb="Aktywność" title="Aktywność" />
      <EmptyState title="Feed aktywności pojawi się w fazie 3">
        Zdarzenia już są zapisywane w dzienniku audytu. Widok z filtrem ludzie / agenci dojdzie razem z API
        agentów.
      </EmptyState>
    </>
  );
}
