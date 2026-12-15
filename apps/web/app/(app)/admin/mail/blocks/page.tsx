import type { Metadata } from 'next';
import { MailBlocks } from '../blocks-tab';

export const metadata: Metadata = { title: 'Poczta · Blokady' };

export default function Page() {
  return <MailBlocks />;
}
