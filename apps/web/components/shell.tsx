'use client';

import { type MeDto, ROLE_LABELS } from '@ap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createContext,
  Fragment,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { api } from '@/lib/api';
import { useAssistantStatus } from '@/lib/assistant';
import { useChatUnread } from '@/lib/chat';
import { useProposalCount } from '@/lib/collab';
import { useLiveUpdates } from '@/lib/live';
import { useProjects } from '@/lib/queries';
import { AccountSecurityModal } from './account-security';
import { CommandProvider, usePalette } from './command-palette';
import { CreateMenu } from './create-menu';
import { Icons } from './icons';
import { LiveNotifications } from './live-notifications';
import { LogoMark } from './logo';
import { hideTabBar, MobileTabBar, sectionTitle, showCreateFab } from './mobile-nav';
import { NotificationBell } from './notifications';
import { TaskUiProvider } from './task-ui';
import { ThemeSelect } from './theme';
import { Avatar, cx } from './ui';
import { MeContext } from './work';

type NavItem = { href: string; label: string; icon: ReactNode };
const MAIN: NavItem[] = [
  { href: '/', label: 'Mój dzień', icon: Icons.home },
  { href: '/tasks', label: 'Zadania', icon: Icons.list },
  { href: '/notes', label: 'Notatki', icon: Icons.note },
  { href: '/diagrams', label: 'Diagramy', icon: Icons.diagram },
  { href: '/artifacts', label: 'Artefakty', icon: Icons.artifact },
  { href: '/projects', label: 'Projekty', icon: Icons.folder },
  { href: '/chat', label: 'Czat i Tablica', icon: Icons.chat },
  { href: '/activity', label: 'Aktywność', icon: Icons.pulse },
];
const TRASH: NavItem = { href: '/trash', label: 'Kosz', icon: Icons.trash };
const PROPOSALS: NavItem = { href: '/proposals', label: 'Propozycje agentów', icon: Icons.inbox };
const ADMIN: NavItem[] = [
  { href: '/admin/users', label: 'Użytkownicy', icon: Icons.users },
  { href: '/admin/agents', label: 'Agenci i klucze API', icon: Icons.bot },
  { href: '/admin/app', label: 'Aplikacja mobilna', icon: Icons.phone },
  { href: '/admin/mail', label: 'Poczta i powiadomienia', icon: Icons.mail },
  { href: '/admin/assistant', label: 'Agent AI', icon: Icons.agent },
];
const AGENT: NavItem = { href: '/agent', label: 'Agent', icon: Icons.agent };

/** „Agent” pod „Mój dzień”, w kolorze agentów: gdy administrator włączył Agenta AI i rola ma dostęp. */
function AgentLink({ active }: { active: boolean }) {
  const status = useAssistantStatus();
  const collapsed = useContext(NavCollapsed);
  if (!status.data?.available) return null;
  return (
    <Link
      href={AGENT.href}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? AGENT.label : undefined}
      className={cx(
        'relative flex h-[34px] items-center gap-2.5 rounded-[3px] px-2 font-medium text-agent',
        collapsed && 'md:justify-center md:px-0',
        active ? 'bg-agentbg' : 'hover:bg-hover',
      )}
    >
      {AGENT.icon}
      <span className={cx('min-w-0 flex-1 truncate', collapsed && 'md:sr-only')}>{AGENT.label}</span>
    </Link>
  );
}

/** Panel zwinięty do ikon (tylko od md; na telefonie zamiast panelu jest dolny pasek). */
const NavCollapsed = createContext(false);

function NavLink({
  item,
  active,
  badge,
  badgeTone = 'agent',
  badgeLabel = 'oczekujących',
}: {
  item: NavItem;
  active: boolean;
  badge?: number;
  badgeTone?: 'agent' | 'blue';
  badgeLabel?: string;
}) {
  const collapsed = useContext(NavCollapsed);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? item.label : undefined}
      className={cx(
        'relative flex h-[34px] items-center gap-2.5 rounded-[3px] px-2 font-medium',
        collapsed && 'md:justify-center md:px-0',
        active ? 'bg-bluebg text-blue' : 'text-ink hover:bg-hover',
      )}
    >
      {item.icon}
      <span className={cx('min-w-0 flex-1 truncate', collapsed && 'md:sr-only')}>{item.label}</span>
      {badge ? (
        <span
          className={cx(
            'rounded-full px-1.5 text-[11px] leading-[18px] font-bold text-on-accent',
            badgeTone === 'blue' ? 'bg-blue' : 'bg-agent',
            collapsed && 'md:absolute md:top-0.5 md:right-0.5 md:px-1 md:text-[10px] md:leading-[14px]',
          )}
        >
          {badge > 99 ? '99+' : badge}
          <span className="sr-only"> {badgeLabel}</span>
        </span>
      ) : null}
    </Link>
  );
}

/** Nagłówek grupy w panelu; po zwinięciu zostaje tylko kreska oddzielająca. */
function NavHeading({ children }: { children: ReactNode }) {
  const collapsed = useContext(NavCollapsed);
  return collapsed ? (
    <>
      <hr aria-hidden className="mx-2 mt-3 mb-2 hidden border-line md:block" />
      <h2 className="mx-2 mt-4 mb-1 text-[11px] font-semibold text-sub md:sr-only">{children}</h2>
    </>
  ) : (
    <h2 className="mx-2 mt-4 mb-1 text-[11px] font-semibold text-sub">{children}</h2>
  );
}

function SidebarProjects({ isActive }: { isActive: (h: string) => boolean }) {
  const projects = useProjects();
  const active = projects.data?.filter((p) => p.status === 'active') ?? [];
  if (!active.length) return null;
  return (
    <>
      <NavHeading>Projekty</NavHeading>
      {active.map((p) => (
        <NavLink
          key={p.key}
          item={{
            href: `/projects/${p.key}`,
            label: p.name,
            icon: (
              <span className="grid size-5 shrink-0 place-items-center rounded-[3px] bg-blue text-[10px] font-bold text-on-accent">
                {p.key[0]}
              </span>
            ),
          }}
          active={isActive(`/projects/${p.key}`)}
        />
      ))}
    </>
  );
}

function ProposalsLink({ active }: { active: boolean }) {
  const count = useProposalCount();
  return <NavLink item={PROPOSALS} active={active} badge={count.data?.pending} />;
}

/** Czat: licznik nieprzeczytanych wiadomości (w tym wzmianek o mnie). */
function ChatLink({ item, active }: { item: NavItem; active: boolean }) {
  const unread = useChatUnread();
  return (
    <NavLink
      item={item}
      active={active}
      badge={unread.data?.unread}
      badgeTone="blue"
      badgeLabel={
        unread.data?.mentions
          ? `nieprzeczytanych, w tym wzmianki: ${unread.data.mentions}`
          : 'nieprzeczytanych'
      }
    />
  );
}

function SearchButton() {
  const { openPalette } = usePalette();
  return (
    <button
      type="button"
      onClick={openPalette}
      aria-keyshortcuts="Meta+K Control+K"
      className="flex h-8 w-9 cursor-pointer items-center gap-2 rounded-[3px] border border-line px-2 text-sub hover:bg-hover max-sm:size-11 max-sm:justify-center max-sm:border-0 max-sm:text-ink sm:w-64"
    >
      {Icons.search}
      <span className="hidden flex-1 text-left sm:inline">Szukaj</span>
      <span className="sr-only sm:hidden">Szukaj</span>
      <kbd className="hidden rounded border border-line px-1 text-[11px] sm:inline">⌘K</kbd>
    </button>
  );
}

/** Subskrypcja zmian na żywo i mały wskaźnik stanu połączenia. */
function LiveStatus({ meId }: { meId: string }) {
  const state = useLiveUpdates(meId);
  const label =
    state === 'live' ? 'Na żywo' : state === 'connecting' ? 'Łączenie…' : 'Brak połączenia na żywo';
  return (
    <span className="hidden items-center gap-1.5 text-xs text-sub sm:flex" title={label} role="status">
      <span
        aria-hidden
        className={cx(
          'size-2 rounded-full',
          state === 'live' ? 'bg-green' : state === 'connecting' ? 'bg-amber' : 'bg-red',
        )}
      />
      {state === 'live' ? null : label}
      <span className="sr-only">{state === 'live' ? label : null}</span>
    </span>
  );
}

function UserMenu({ me }: { me: MeDto }) {
  const [open, setOpen] = useState(false);
  const [security, setSecurity] = useState(false);
  const { openHelp } = usePalette();
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
    router.refresh();
  };
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="grid size-11 cursor-pointer place-items-center rounded-full hover:bg-hover md:size-9"
        aria-label="Menu konta"
      >
        <Avatar name={me.name} color={me.avatarColor} />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-line bg-bg py-2 shadow-lg"
        >
          <div className="px-4 pb-2">
            <div className="font-semibold">{me.name}</div>
            <div className="truncate text-xs text-sub">{me.email}</div>
            <div className="mt-1 text-xs text-sub">Rola: {ROLE_LABELS[me.role]}</div>
          </div>
          <div className="border-t border-line">
            <ThemeSelect />
          </div>
          <div className="border-t border-line pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                openHelp();
              }}
              className="flex w-full cursor-pointer items-center px-4 py-2 text-left hover:bg-hover"
            >
              <span className="flex-1">Skróty klawiszowe</span>
              <kbd className="rounded border border-line px-1.5 text-[11px] text-sub">?</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                setSecurity(true);
              }}
              className="w-full cursor-pointer px-4 py-2 text-left hover:bg-hover"
            >
              Bezpieczeństwo konta
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={logout}
              className="w-full cursor-pointer px-4 py-2 text-left hover:bg-hover"
            >
              Wyloguj się
            </button>
          </div>
        </div>
      ) : null}
      <AccountSecurityModal open={security} onClose={() => setSecurity(false)} />
    </div>
  );
}

export function Shell({ me, children }: { me: MeDto; children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } }),
  );
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(localStorage.getItem('ap:nav-collapsed') === '1'), []);
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem('ap:nav-collapsed', c ? '0' : '1');
      return !c;
    });
  const pathname = usePathname();
  const search = useSearchParams();
  const tabBar = !hideTabBar(pathname, search);
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return (
    <MeContext.Provider value={me}>
      <QueryClientProvider client={client}>
        <Suspense>
          <TaskUiProvider>
            <CommandProvider>
              <a
                href="#main"
                className="sr-only-focusable fixed top-2 left-2 z-50 rounded bg-blue px-3 py-2 font-medium text-on-accent"
              >
                Przejdź do treści
              </a>
              <div
                className={cx(
                  'grid h-full grid-rows-[48px_minmax(0,1fr)]',
                  collapsed ? 'md:grid-cols-[56px_minmax(0,1fr)]' : 'md:grid-cols-[232px_minmax(0,1fr)]',
                )}
              >
                <header className="col-span-full flex items-center gap-1 border-b border-line px-3 md:gap-2.5">
                  <Link
                    href="/"
                    className={cx(
                      'flex min-w-0 items-center gap-2 font-bold',
                      collapsed ? 'md:w-[34px]' : 'md:w-[208px]',
                    )}
                  >
                    <LogoMark size={24} className="shrink-0" />
                    <span className={cx('max-md:hidden', collapsed && 'md:sr-only')}>Agents Project</span>
                    <span className="truncate text-base md:hidden">{sectionTitle(pathname)}</span>
                  </Link>
                  <span className="flex-1" />
                  <SearchButton />
                  <LiveStatus meId={me.id} />
                  <NotificationBell me={me} />
                  <UserMenu me={me} />
                  <div className="max-md:hidden">
                    <CreateMenu />
                  </div>
                </header>
                <aside
                  className={cx(
                    'hidden flex-col overflow-y-auto border-r border-line bg-side px-2 py-3 md:flex',
                  )}
                >
                  <NavCollapsed.Provider value={collapsed}>
                    <nav aria-label="Główna nawigacja" className="flex-1">
                      {MAIN.map((i) =>
                        i.href === '/chat' ? (
                          <ChatLink key={i.href} item={i} active={isActive(i.href)} />
                        ) : i.href === '/' ? (
                          <Fragment key={i.href}>
                            <NavLink item={i} active={pathname === '/'} />
                            <AgentLink active={isActive(AGENT.href)} />
                          </Fragment>
                        ) : (
                          <NavLink key={i.href} item={i} active={isActive(i.href)} />
                        ),
                      )}
                      {me.role !== 'viewer' ? <ProposalsLink active={isActive(PROPOSALS.href)} /> : null}
                      <NavLink item={TRASH} active={isActive(TRASH.href)} />
                      <SidebarProjects isActive={isActive} />
                      {me.role === 'admin' ? (
                        <>
                          <NavHeading>Administracja</NavHeading>
                          {ADMIN.map((i) => (
                            <NavLink key={i.href} item={i} active={isActive(i.href)} />
                          ))}
                        </>
                      ) : null}
                    </nav>
                  </NavCollapsed.Provider>
                  <button
                    type="button"
                    onClick={toggleCollapsed}
                    aria-label={collapsed ? 'Rozwiń panel boczny' : 'Zwiń panel boczny'}
                    aria-expanded={!collapsed}
                    title={collapsed ? 'Rozwiń panel' : 'Zwiń panel'}
                    className={cx(
                      'mt-3 hidden h-[34px] shrink-0 cursor-pointer items-center gap-2.5 rounded-[3px] px-2 text-[13px] text-sub hover:bg-hover hover:text-ink md:flex',
                      collapsed && 'justify-center px-0',
                    )}
                  >
                    <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="shrink-0">
                      <rect
                        x="1.75"
                        y="2.75"
                        width="12.5"
                        height="10.5"
                        rx="1.75"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.4}
                      />
                      <path d="M6 2.75v10.5" stroke="currentColor" strokeWidth={1.4} />
                      <path
                        d={collapsed ? 'm9 6 2 2-2 2' : 'm11 6-2 2 2 2'}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.4}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    {collapsed ? null : <span>Zwiń panel</span>}
                  </button>
                </aside>
                {tabBar ? <MobileTabBar /> : null}
                {tabBar && showCreateFab(pathname) ? <CreateMenu variant="fab" /> : null}
                <LiveNotifications />
                <main
                  id="main"
                  tabIndex={-1}
                  className={cx(
                    'overflow-auto px-4 pt-5 pb-10 outline-none md:px-6',
                    tabBar && 'max-md:pb-[calc(96px+env(safe-area-inset-bottom))]',
                  )}
                >
                  {children}
                </main>
              </div>
            </CommandProvider>
          </TaskUiProvider>
        </Suspense>
      </QueryClientProvider>
    </MeContext.Provider>
  );
}
