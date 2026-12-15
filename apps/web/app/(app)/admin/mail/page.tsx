import type { Metadata } from 'next';
import { MailOverview } from './overview-tab';

export const metadata: Metadata = { title: 'Poczta · Przegląd' };

export default function Page() {
  return <MailOverview />;
}
