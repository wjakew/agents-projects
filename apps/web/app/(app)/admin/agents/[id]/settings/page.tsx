import type { Metadata } from 'next';
import { AgentSettings } from '../settings-tab';

export const metadata: Metadata = { title: 'Agent · Ustawienia' };

export default function Page() {
  return <AgentSettings />;
}
