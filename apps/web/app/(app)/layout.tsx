import { Shell } from '@/components/shell';
import { requireMe } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe();
  return <Shell me={me}>{children}</Shell>;
}
