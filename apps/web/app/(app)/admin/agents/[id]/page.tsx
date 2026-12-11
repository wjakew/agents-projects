import type { Metadata } from 'next';
import { AgentOverview } from './overview-tab';

export const metadata: Metadata = { title: 'Agent' };

export default function Page() {
  return <AgentOverview />;
}
