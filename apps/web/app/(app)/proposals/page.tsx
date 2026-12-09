import type { Metadata } from 'next';
import { ProposalsView } from './proposals-view';

export const metadata: Metadata = { title: 'Propozycje agentów' };

export default function Page() {
  return <ProposalsView />;
}
