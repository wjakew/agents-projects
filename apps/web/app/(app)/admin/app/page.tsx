import type { Metadata } from 'next';
import { AppKeys } from './keys-tab';

export const metadata: Metadata = { title: 'Aplikacja mobilna · Klucze' };

export default function Page() {
  return <AppKeys />;
}
