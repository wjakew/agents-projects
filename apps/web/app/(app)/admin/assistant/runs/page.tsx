import type { Metadata } from 'next';
import { AssistantRuns } from '../runs-tab';

export const metadata: Metadata = { title: 'Agent AI · Zapytania' };

export default function Page() {
  return <AssistantRuns />;
}
