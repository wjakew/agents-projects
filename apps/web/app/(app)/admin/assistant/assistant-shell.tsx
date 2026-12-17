'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cx, Lozenge } from '@/components/ui';
import { useAdminSettings } from './shared';

const TABS = [
  { href: '/admin/assistant', label: 'Dostawca' },
  { href: '/admin/assistant/access', label: 'Dostęp i limity' },
  { href: '/admin/assistant/usage', label: 'Zużycie' },
  { href: '/admin/assistant/runs', label: 'Zapytania' },
];

/** Administracja → Agent AI: nagłówek ze stanem i zakładki; każda zakładka to osobna strona. */
export function AssistantShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const s = useAdminSettings().data;
  return (
    <>
      <p className="mb-1 text-[13px] text-sub max-md:hidden">Administracja</p>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl leading-tight font-semibold tracking-[-0.01em] max-md:sr-only">Agent AI</h1>
        {s ? s.enabled ? <Lozenge tone="green">włączony</Lozenge> : <Lozenge>wyłączony</Lozenge> : null}
      </div>
      <p className="mt-0.5 text-[13px] text-sub max-md:hidden">
        Dostawca modelu, kto może używać agenta, limity, koszty i dziennik zapytań.
      </p>
      <nav
        aria-label="Sekcje Agenta AI"
        className="mt-4 mb-5 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] max-md:-mx-4 max-md:px-3"
      >
        {TABS.map((t) => {
          const on = path === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={on ? 'page' : undefined}
              className={cx(
                '-mb-px inline-flex h-10 shrink-0 items-center border-b-2 px-3 font-medium whitespace-nowrap max-md:h-11',
                on ? 'border-blue text-blue' : 'border-transparent text-sub hover:text-ink',
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
