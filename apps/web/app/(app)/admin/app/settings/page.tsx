import type { Metadata } from 'next';
import { AppSettings } from '../settings-tab';

export const metadata: Metadata = { title: 'Aplikacja mobilna · Zasady' };

export default function Page() {
  return <AppSettings />;
}
