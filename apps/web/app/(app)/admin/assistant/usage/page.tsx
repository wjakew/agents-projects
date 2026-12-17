import type { Metadata } from 'next';
import { AssistantUsage } from '../usage-tab';

export const metadata: Metadata = { title: 'Agent AI · Zużycie' };

export default function Page() {
  return <AssistantUsage />;
}
