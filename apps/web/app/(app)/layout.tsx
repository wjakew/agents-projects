import { redirect } from 'next/navigation';
import { Shell } from '@/components/shell';
import { requireMe } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe();
  // Hasło tymczasowe albo brak TOTP: najpierw konfiguracja konta (API i tak odrzuci inne żądania).
  if (me.setup) redirect('/setup');
  return <Shell me={me}>{children}</Shell>;
}
