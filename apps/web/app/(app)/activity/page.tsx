import type { Metadata } from 'next';
import { ActivityView } from './activity-view';

export const metadata: Metadata = { title: 'Aktywność' };

export default function Page() {
  return <ActivityView />;
}
