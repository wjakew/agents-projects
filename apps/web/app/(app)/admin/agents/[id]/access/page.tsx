import type { Metadata } from 'next';
import { AgentAccess } from '../access-tab';

export const metadata: Metadata = { title: 'Agent · Dostęp' };

export default function Page() {
  return <AgentAccess />;
}
