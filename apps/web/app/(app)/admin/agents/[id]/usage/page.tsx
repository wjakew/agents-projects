import type { Metadata } from 'next';
import { AgentUsageTab } from '../usage-tab';

export const metadata: Metadata = { title: 'Agent · Użycie API' };

export default function Page() {
  return <AgentUsageTab />;
}
