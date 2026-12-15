import type { Metadata } from 'next';
import { AppPush } from '../push-tab';

export const metadata: Metadata = { title: 'Aplikacja mobilna · Powiadomienia' };

export default function Page() {
  return <AppPush />;
}
