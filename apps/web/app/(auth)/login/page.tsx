import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth-forms';
import { onboardingStatus } from '@/lib/server';

export const metadata: Metadata = { title: 'Logowanie' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  // Świeża instalacja bez kont: najpierw kreator pierwszego administratora.
  if ((await onboardingStatus()).needsAdmin) redirect('/welcome');
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
