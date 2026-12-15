import type { Metadata } from 'next';
import { MailLog } from '../log-tab';

export const metadata: Metadata = { title: 'Poczta · Dziennik wysyłek' };

export default function Page() {
  return <MailLog />;
}
