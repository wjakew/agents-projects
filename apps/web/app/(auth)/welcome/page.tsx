import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OnboardingForm } from '@/components/onboarding-form';
import { onboardingStatus } from '@/lib/server';

export const metadata: Metadata = { title: 'Pierwsze uruchomienie' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const status = await onboardingStatus();
  if (!status.needsAdmin) redirect('/login');
  return <OnboardingForm tokenRequired={status.tokenRequired} />;
}
