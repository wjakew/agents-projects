import type { MeDto, OnboardingStatusDto } from '@ap/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** Stan pierwszego uruchomienia (publiczny endpoint API). Przy błędzie API zakładamy, że konto już jest. */
export async function onboardingStatus(): Promise<OnboardingStatusDto> {
  try {
    const res = await fetch(`${API}/api/v1/onboarding`, { cache: 'no-store' });
    if (res.ok) return res.json();
  } catch {
    // API niedostępne: strona logowania pokaże błąd przy próbie logowania.
  }
  return { needsAdmin: false, tokenRequired: false };
}

/** Zalogowany użytkownik dla komponentów serwerowych; bez sesji przekierowuje na /login. */
export async function requireMe(): Promise<MeDto> {
  const cookie = (await cookies()).toString();
  const res = await fetch(`${API}/api/v1/auth/me`, { headers: { cookie }, cache: 'no-store' });
  if (res.status === 401) redirect('/login');
  if (!res.ok) throw new Error(`API /auth/me: ${res.status}`);
  return res.json();
}
