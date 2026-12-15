import type { Metadata } from 'next';
import { MailProvider } from '../provider-tab';

export const metadata: Metadata = { title: 'Poczta · Dostawca' };

export default function Page() {
  return <MailProvider />;
}
