import type { Metadata } from 'next';
import { AppDevices } from '../devices-tab';

export const metadata: Metadata = { title: 'Aplikacja mobilna · Urządzenia' };

export default function Page() {
  return <AppDevices />;
}
