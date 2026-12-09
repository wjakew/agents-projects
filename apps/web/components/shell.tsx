'use client';

import { type MeDto, ROLE_LABELS } from '@ap/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useLiveUpdates } from '@/lib/live';
import { useProjects } from '@/lib/queries';
import { Icons } from './icons';
import { TaskUiProvider, useTaskUi } from './task-ui';
import { Avatar, Button, cx } from './ui';
import { MeContext, useCanWrite } from './work';

type NavItem = { href: string; label: string; icon: ReactNode };
const MAIN: NavItem[] = [
  { href: '/tasks', label: 'Zadania', icon: Icons.list },
  { href: '/notes', label: 'Notatki', icon: Icons.note },
  { href: '/projects', label: 'Projekty', icon: Icons.folder },
  { href: '/activity', label: 'Aktywność', icon: Icons.pulse },
];
const TRASH: NavItem = { href: '/trash', label: 'Kosz', icon: Icons.trash };
const ADMIN: NavItem[] = [
  { href: '/admin/users', label: 'Użytkownicy', icon: Icons.users },
  { href: '/admin/agents', label: 'Agenci i klucze API', icon: Icons.bot },
];

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex h-[34px] items-center gap-2.5 rounded-[3px] px-2 font-medium',
        active ? 'bg-bluebg text-blue shadow-[inset_3px_0_0_var(--blue)]' : 'text-ink hover:bg-hover',
      )}
    >
      {item.icon}
      <span>{item.label}</span>
    </Link>
  );
}

function SidebarProjects({ isActive }: { isActive: (h: string) => boolean }) {
  const projects = useProjects();
  const active = projects.data?.filter((p) => p.status === 'active') ?? [];
  if (!active.length) return null;
  return (
    <>
      <h2 className="mx-2 mt-4 mb-1 text-[11px] font-semibold text-sub">Projekty</h2>
      {active.map((p) => (
        <NavLink
          key={p.key}
          item={{
            href: `/projects/${p.key}`,
            label: p.name,
            icon: (
              <span className="grid size-5 shrink-0 place-items-center rounded-[3px] bg-blue text-[10px] font-bold text-white">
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

function CreateButton() {
  const { openCreate } = useTaskUi();
  const canWrite = useCanWrite();
  const pathname = usePathname();
  if (!canWrite) return null;
  const projectKey = /^\/projects\/([A-Z0-9]+)/.exec(pathname)?.[1] ?? null;
  return (
    <Button variant="primary" onClick={() => openCreate({ projectKey })}>
      + Utwórz
    </Button>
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
        className="grid size-9 cursor-pointer place-items-center rounded-full hover:bg-hover"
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
          <div className="border-t border-line pt-1">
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
    </div>
  );
}

export function Shell({ me, children }: { me: MeDto; children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1 } } }),
  );
  const [sideOpen, setSideOpen] = useState(false);
  const pathname = usePathname();
  // biome-ignore lint/correctness/useExhaustiveDependencies: zamknięcie menu po zmianie strony
  useEffect(() => setSideOpen(false), [pathname]);
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return (
    <MeContext.Provider value={me}>
      <QueryClientProvider client={client}>
        <Suspense>
          <TaskUiProvider>
            <div className="grid h-full grid-rows-[48px_minmax(0,1fr)] md:grid-cols-[232px_minmax(0,1fr)]">
              <header className="col-span-full flex items-center gap-2.5 border-b border-line px-3">
                <button
                  type="button"
                  className="grid size-9 cursor-pointer place-items-center rounded md:hidden"
                  aria-label="Pokaż menu"
                  aria-expanded={sideOpen}
                  onClick={() => setSideOpen((o) => !o)}
                >
                  {Icons.menu}
                </button>
                <Link href="/" className="flex items-center gap-2 font-bold md:w-[208px]">
                  <span className="grid size-6 place-items-center rounded-[5px] bg-blue text-[13px] text-white">
                    A
                  </span>
                  Agents Project
                </Link>
                <CreateButton />
                <span className="flex-1" />
                <LiveStatus meId={me.id} />
                <UserMenu me={me} />
              </header>
              <aside
                className={cx(
                  'overflow-y-auto border-r border-line bg-side px-2 py-3',
                  'max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:w-64 max-md:transition-transform',
                  sideOpen ? 'max-md:translate-x-0 max-md:shadow-xl' : 'max-md:-translate-x-full',
                )}
              >
                <nav aria-label="Główna nawigacja">
                  {MAIN.map((i) => (
                    <NavLink key={i.href} item={i} active={isActive(i.href)} />
                  ))}
                  <NavLink item={TRASH} active={isActive(TRASH.href)} />
                  <SidebarProjects isActive={isActive} />
                  {me.role === 'admin' ? (
                    <>
                      <h2 className="mx-2 mt-4 mb-1 text-[11px] font-semibold text-sub">Administracja</h2>
                      {ADMIN.map((i) => (
                        <NavLink key={i.href} item={i} active={isActive(i.href)} />
                      ))}
                    </>
                  ) : null}
                </nav>
              </aside>
              {sideOpen ? (
                <button
                  type="button"
                  aria-label="Zamknij menu"
                  className="fixed inset-0 z-20 bg-black/30 md:hidden"
                  onClick={() => setSideOpen(false)}
                />
              ) : null}
              <main className="overflow-auto px-4 pt-5 pb-10 md:px-6">{children}</main>
            </div>
          </TaskUiProvider>
        </Suspense>
      </QueryClientProvider>
    </MeContext.Provider>
  );
}
