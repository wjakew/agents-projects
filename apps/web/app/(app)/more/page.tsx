import type { Metadata } from 'next';
import { MoreView } from '@/components/mobile-nav';

export const metadata: Metadata = { title: 'Więcej' };

export default function Page() {
  return <MoreView />;
}
