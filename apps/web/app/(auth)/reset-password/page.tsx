import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RequestResetForm } from '@/components/auth-forms';

export const metadata: Metadata = { title: 'Reset hasła' };

export default function Page() {
  return (
    <Suspense>
      <RequestResetForm />
    </Suspense>
  );
}
