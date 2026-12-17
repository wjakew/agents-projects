import type { Metadata } from 'next';
import { AssistantProviderTab } from './provider-tab';

export const metadata: Metadata = { title: 'Agent AI · Dostawca' };

export default function Page() {
  return <AssistantProviderTab />;
}
