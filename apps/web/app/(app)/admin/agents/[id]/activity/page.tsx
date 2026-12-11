import type { Metadata } from 'next';
import { AgentActivity } from '../activity-tab';

export const metadata: Metadata = { title: 'Agent · Aktywność' };

export default function Page() {
  return <AgentActivity />;
}
