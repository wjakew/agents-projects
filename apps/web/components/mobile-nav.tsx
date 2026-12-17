'use client';

import { ROLE_LABELS } from '@ap/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { api } from '@/lib/api';
import { useAssistantStatus } from '@/lib/assistant';
import { useChatUnread } from '@/lib/chat';
import { useProposalCount } from '@/lib/collab';
import { useProjects } from '@/lib/queries';
import { AccountSecurityModal } from './account-security';
import { Icons } from './icons';
import { THEME_LABELS, type Theme, useTheme } from './theme';
import { Avatar, cx } from './ui';
import { useMe } from './work';

/** Tytuł sekcji w górnym pasku na telefonie (na desktopie jest tam nazwa aplikacji). */
const TITLES: [string, string][] = [
  ['/tasks', 'Zadania'],
  ['/notes', 'Notatki'],
  ['/diagrams', 'Diagramy'],
  ['/artifacts', 'Artefakty'],
  ['/projects', 'Projekty'],
  ['/chat', 'Czat i Tablica'],
  ['/activity', 'Aktywność'],
  ['/proposals', 'Propozycje agentów'],
  ['/trash', 'Kosz'],
  ['/admin/users', 'Użytkownicy'],
  ['/admin/agents', 'Agenci'],
  ['/admin/app', 'Aplikacja mobilna'],
  ['/admin/mail', 'Poczta'],
  ['/admin/assistant', 'Agent AI'],
  ['/agent', 'Agent'],
  ['/more', 'Więcej'],
];
export function sectionTitle(pathname: string): string {
  if (pathname === '/') return 'Mój dzień';
  return TITLES.find(([h]) => pathname === h || pathname.startsWith(`${h}/`))?.[1] ?? 'Agents Project';
}

/** Ścieżki, na których dolny pasek podświetla „Więcej”. */
const MORE = ['/more', '/chat', '/notes', '/diagrams', '/artifacts', '/activity', '/trash', '/admin'];

/** Strony, na których pływający przycisk „Utwórz” ma sens (listy i tablice, bez edytorów). */
export function showCreateFab(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/tasks' ||
    pathname === '/diagrams' ||
    pathname === '/projects' ||
    /^\/projects\/[^/]+$/.test(pathname)
  );
}

/**
 * Edytory na pełnym ekranie (notatka, diagram, artefakt) i rozmowa w czacie (pole wiadomości na dole)
 * chowają dolny pasek, żeby zyskać miejsce.
 */
export function hideTabBar(pathname: string, search: URLSearchParams): boolean {
  return (
    /^\/(diagrams|artifacts|chat|agent)\/[^/]+$/.test(pathname) ||
    (pathname === '/notes' && search.has('note'))
  );
}

const isActive = (pathname: string, href: string) =>
  href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

function Tab({
  href,
  label,
  icon,
  active,
  badge,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] leading-[14px] font-semibold [&_svg]:size-[22px]',
        active ? 'text-blue' : 'text-sub',
      )}
    >
      {icon}
      {badge ? (
        <span className="absolute top-1 left-1/2 ml-1.5 h-[18px] min-w-[18px] rounded-full bg-agent px-[5px] text-center text-[11px] leading-[18px] font-bold text-on-accent">
          {badge}
          <span className="sr-only"> oczekujących</span>
        </span>
      ) : null}
      <span className="max-w-full truncate px-0.5">{label}</span>
    </Link>
  );
}

function ProposalsTab({ active }: { active: boolean }) {
  const count = useProposalCount();
  return (
    <Tab
      href="/proposals"
      label="Propozycje"
      icon={Icons.inbox}
      active={active}
      badge={count.data?.pending}
    />
  );
}

/** Dolny pasek nawigacji na telefonie (poniżej md); zastępuje panel boczny. */
export function MobileTabBar() {
  const pathname = usePathname();
  const me = useMe();
  // Agent AI włączony: „Agent” zastępuje „Projekty”, a projekty są w „Więcej” (ADR-029).
  const agent = !!useAssistantStatus().data?.available;
  const more = [...MORE, ...(agent ? ['/projects'] : [])].some((h) => isActive(pathname, h));
  return (
    <nav
      aria-label="Nawigacja dolna"
      className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-bg px-1 pt-1 pb-[max(4px,env(safe-area-inset-bottom))] md:hidden"
    >
      <Tab href="/" label="Mój dzień" icon={Icons.home} active={pathname === '/'} />
      <Tab href="/tasks" label="Zadania" icon={Icons.list} active={isActive(pathname, '/tasks')} />
      {agent ? (
        <Tab href="/agent" label="Agent" icon={Icons.agent} active={isActive(pathname, '/agent')} />
      ) : (
        <Tab href="/projects" label="Projekty" icon={Icons.folder} active={isActive(pathname, '/projects')} />
      )}
      {me.role !== 'viewer' ? (
        <ProposalsTab active={isActive(pathname, '/proposals')} />
      ) : (
        <Tab href="/notes" label="Notatki" icon={Icons.note} active={isActive(pathname, '/notes')} />
      )}
      <Tab href="/more" label="Więcej" icon={Icons.menu} active={more} />
    </nav>
  );
}

function Row({
  href,
  icon,
  label,
  badge,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  badge?: ReactNode;
}) {
  return (
    <Link href={href} className="flex min-h-12 items-center gap-3 px-4 text-[15px] hover:bg-hover">
      <span className="text-sub">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge}
      <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="text-sub">
        <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
      </svg>
    </Link>
  );
}

function ChatRow() {
  const unread = useChatUnread();
  const n = unread.data?.unread ?? 0;
  return (
    <Row
      href="/chat"
      icon={Icons.chat}
      label="Czat i Tablica"
      badge={
        n ? (
          <span className="h-[18px] min-w-[18px] rounded-full bg-blue px-[5px] text-center text-[11px] leading-[18px] font-bold text-on-accent">
            {n > 99 ? '99+' : n}
            <span className="sr-only"> nieprzeczytanych</span>
          </span>
        ) : null
      }
    />
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="px-4 pt-5 pb-1.5 text-xs font-semibold text-sub">{children}</h2>;
}

/** Ekran „Więcej”: pozostałe sekcje, projekty, administracja i konto. */
export function MoreView() {
  const me = useMe();
  const agent = !!useAssistantStatus().data?.available;
  const router = useRouter();
  const projects = useProjects();
  const { theme, setTheme } = useTheme();
  const [security, setSecurity] = useState(false);
  const active = projects.data?.filter((p) => p.status === 'active') ?? [];
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
    router.refresh();
  };
  return (
    <div className="-mx-4 -mt-5 md:mx-auto md:mt-0 md:max-w-xl">
      <div className="flex items-center gap-3 border-b border-line px-4 py-4">
        <Avatar name={me.name} color={me.avatarColor} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{me.name}</div>
          <div className="truncate text-xs text-sub">
            {me.email} · {ROLE_LABELS[me.role]}
          </div>
        </div>
      </div>
      <nav aria-label="Pozostałe sekcje">
        <Heading>Praca</Heading>
        {agent ? <Row href="/projects" icon={Icons.folder} label="Projekty" /> : null}
        <Row href="/notes" icon={Icons.note} label="Notatki" />
        <Row href="/diagrams" icon={Icons.diagram} label="Diagramy" />
        <Row href="/artifacts" icon={Icons.artifact} label="Artefakty" />
        <ChatRow />
        <Row href="/activity" icon={Icons.pulse} label="Aktywność" />
        {me.role === 'viewer' ? (
          <Row href="/proposals" icon={Icons.inbox} label="Propozycje agentów" />
        ) : null}
        <Row href="/trash" icon={Icons.trash} label="Kosz" />
        {active.length ? (
          <>
            <Heading>Projekty</Heading>
            {active.map((p) => (
              <Row
                key={p.key}
                href={`/projects/${p.key}`}
                label={p.name}
                icon={
                  <span className="grid size-[22px] place-items-center rounded-[4px] bg-blue text-[11px] font-bold text-on-accent">
                    {p.key[0]}
                  </span>
                }
              />
            ))}
          </>
        ) : null}
        {me.role === 'admin' ? (
          <>
            <Heading>Administracja</Heading>
            <Row href="/admin/users" icon={Icons.users} label="Użytkownicy" />
            <Row href="/admin/agents" icon={Icons.bot} label="Agenci i klucze API" />
            <Row href="/admin/app" icon={Icons.phone} label="Aplikacja mobilna" />
            <Row href="/admin/mail" icon={Icons.mail} label="Poczta i powiadomienia" />
            <Row href="/admin/assistant" icon={Icons.agent} label="Agent AI" />
          </>
        ) : null}
      </nav>
      <Heading>Konto</Heading>
      <fieldset className="px-4 pb-2">
        <legend className="sr-only">Motyw</legend>
        <div className="flex rounded-md bg-soft p-0.5">
          {(Object.keys(THEME_LABELS) as Theme[]).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={theme === t}
              onClick={() => setTheme(t)}
              className={cx(
                'h-10 flex-1 cursor-pointer rounded-[4px] text-[13px]',
                theme === t ? 'bg-bg font-semibold text-blue shadow-sm' : 'font-medium text-sub',
              )}
            >
              {THEME_LABELS[t]}
            </button>
          ))}
        </div>
      </fieldset>
      <button
        type="button"
        onClick={() => setSecurity(true)}
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 text-left text-[15px] hover:bg-hover"
      >
        <span className="text-sub">{Icons.lock}</span>
        Bezpieczeństwo konta
      </button>
      <button
        type="button"
        onClick={logout}
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 text-left text-[15px] text-red hover:bg-hover"
      >
        {Icons.logout}
        Wyloguj się
      </button>
      <AccountSecurityModal open={security} onClose={() => setSecurity(false)} />
    </div>
  );
}
