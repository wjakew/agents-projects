import type { Metadata } from 'next';
import { AgentKeys } from '../keys-tab';

export const metadata: Metadata = { title: 'Agent · Klucze' };

export default function Page() {
  return <AgentKeys />;
}
