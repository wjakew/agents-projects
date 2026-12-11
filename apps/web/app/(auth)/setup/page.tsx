import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SetupWizard } from '@/components/setup-wizard';
import { requireMe } from '@/lib/server';

export const metadata: Metadata = { title: 'Konfiguracja konta' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const me = await requireMe();
  if (!me.setup) redirect('/');
  return <SetupWizard me={me} />;
}
