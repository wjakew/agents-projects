import type { Metadata } from 'next';
import { NotificationRules } from '../rules-tab';

export const metadata: Metadata = { title: 'Poczta · Zasady powiadomień' };

export default function Page() {
  return <NotificationRules />;
}
