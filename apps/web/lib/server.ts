import type { MeDto } from '@ap/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** Zalogowany użytkownik dla komponentów serwerowych; bez sesji przekierowuje na /login. */
export async function requireMe(): Promise<MeDto> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API}/api/v1/auth/me`, { headers: { cookie }, cache: 'no-store' });
  if (res.status === 401) redirect('/login');
  if (!res.ok) throw new Error(`API /auth/me: ${res.status}`);
  return res.json();
}
