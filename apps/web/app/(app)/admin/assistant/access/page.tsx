import type { Metadata } from 'next';
import { AssistantAccess } from '../access-tab';

export const metadata: Metadata = { title: 'Agent AI · Dostęp i limity' };

export default function Page() {
  return <AssistantAccess />;
}
