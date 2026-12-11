import type { Metadata } from 'next';
import { AgentWebhooks } from '../webhooks-tab';

export const metadata: Metadata = { title: 'Agent · Webhooki' };

export default function Page() {
  return <AgentWebhooks />;
}
