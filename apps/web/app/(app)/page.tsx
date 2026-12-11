import type { Metadata } from 'next';
import { DashboardView } from './dashboard-view';

export const metadata: Metadata = { title: 'Mój dzień' };

/** Strona startowa po zalogowaniu: pulpit „Mój dzień” (ADR-018). */
export default function Home() {
  return <DashboardView />;
}
