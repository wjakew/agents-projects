import type { Metadata } from 'next';
import { MailTemplates } from '../templates-tab';

export const metadata: Metadata = { title: 'Poczta · Szablony' };

export default function Page() {
  return <MailTemplates />;
}
