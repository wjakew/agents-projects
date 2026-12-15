'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { cx } from '@/components/ui';

const TABS = [
  { href: '/admin/mail', label: 'Przegląd' },
  { href: '/admin/mail/provider', label: 'Dostawca' },
  { href: '/admin/mail/rules', label: 'Zasady powiadomień' },
  { href: '/admin/mail/templates', label: 'Szablony' },
  { href: '/admin/mail/log', label: 'Dziennik wysyłek' },
  { href: '/admin/mail/blocks', label: 'Blokady' },
];

/** Administracja → Poczta i powiadomienia: nagłówek i zakładki; każda zakładka to osobna strona. */
export function MailShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <>
      <p className="mb-1 text-[13px] text-sub max-md:hidden">Administracja</p>
      <h1 className="text-2xl leading-tight font-semibold tracking-[-0.01em] max-md:sr-only">
        Poczta i powiadomienia
      </h1>
      <p className="mt-0.5 text-[13px] text-sub max-md:hidden">
        Dostawca e-mail, zasady powiadomień, treść wiadomości i historia wysyłek.
      </p>
      <nav
        aria-label="Sekcje poczty"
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
