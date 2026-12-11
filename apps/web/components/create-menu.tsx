'use client';

import * as M from '@radix-ui/react-dropdown-menu';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef } from 'react';
import { useCreateNote } from '@/lib/queries';
import { Icons } from './icons';
import { Chevron } from './picker';
import { useTaskUi } from './task-ui';
import { cx, Spinner } from './ui';
import { useCanWrite, useMe } from './work';

/** Rodzaje obiektów, które strona otwiera własnym oknem tworzenia. */
export type CreateKind = 'project' | 'diagram' | 'agent' | 'invite' | 'user';
const EVENT = 'ap:create';
const PAGE: Record<CreateKind, string> = {
  project: '/projects',
  diagram: '/diagrams',
  agent: '/admin/agents',
  invite: '/admin/users',
  user: '/admin/users',
};

/**
 * Strona z oknem tworzenia nasłuchuje polecenia z menu „Utwórz”:
 * zdarzenia, gdy już na niej jesteśmy, albo ?create=… po przejściu z innej strony.
 */
/** Otwiera okno tworzenia na jego stronie: zdarzeniem, gdy już tam jesteśmy, albo przez ?create=…. */
export function requestCreate(kind: CreateKind, pathname: string, push: (href: string) => void) {
  if (pathname === PAGE[kind]) window.dispatchEvent(new CustomEvent(EVENT, { detail: kind }));
  else push(`${PAGE[kind]}?create=${kind}`);
}

export function useCreateIntent(kind: CreateKind, open: () => void) {
  const router = useRouter();
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('create') === kind) {
      openRef.current();
      // Bez parametru w adresie, żeby odświeżenie nie otwierało okna ponownie.
      url.searchParams.delete('create');
      router.replace(url.pathname + url.search, { scroll: false });
    }
    const h = (e: Event) => {
      if ((e as CustomEvent<CreateKind>).detail === kind) openRef.current();
    };
    window.addEventListener(EVENT, h);
    return () => window.removeEventListener(EVENT, h);
  }, [kind, router]);
}

function Item({
  icon,
  label,
  description,
  shortcut,
  busy,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  description: string;
  shortcut?: string;
  busy?: boolean;
  onSelect: () => void;
}) {
  return (
    <M.Item
      onSelect={onSelect}
      className="group flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 outline-none data-[highlighted]:bg-hover max-md:min-h-12"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-soft text-sub group-data-[highlighted]:bg-bluebg group-data-[highlighted]:text-blue">
        {busy ? <Spinner /> : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block truncate text-xs text-sub">{description}</span>
      </span>
      {shortcut ? (
        <kbd className="shrink-0 rounded border border-line px-1.5 text-[11px] text-sub max-md:hidden">
          {shortcut}
        </kbd>
      ) : null}
    </M.Item>
  );
}

/** Przycisk „Utwórz” w górnym pasku: menu zadań, notatek, projektów i (dla administratora) agentów i zaproszeń. */
export function CreateMenu({ variant = 'header' }: { variant?: 'header' | 'fab' }) {
  const { openCreate } = useTaskUi();
  const canWrite = useCanWrite();
  const me = useMe();
  const pathname = usePathname();
  const router = useRouter();
  const createNote = useCreateNote();
  if (!canWrite) return null;
  const projectKey = /^\/projects\/([A-Z0-9]+)/.exec(pathname)?.[1] ?? null;

  const openPage = (kind: CreateKind) => requestCreate(kind, pathname, router.push);
  const newNote = () =>
    createNote.mutate(
      { title: 'Nowa notatka', projectKey },
      { onSuccess: (n) => router.push(`/notes?note=${n.key}&edit=1`) },
    );

  return (
    <M.Root>
      <M.Trigger asChild>
        <button
          type="button"
          aria-label="Utwórz"
          className={cx(
            variant === 'fab'
              ? 'fixed right-4 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 grid size-14 cursor-pointer place-items-center rounded-2xl bg-blue text-on-accent shadow-[0_4px_12px_rgba(9,30,66,.3)] md:hidden [&_svg]:size-6'
              : 'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[3px] bg-blue px-2.5 font-medium text-on-accent transition hover:brightness-110',
            'outline-none focus-visible:ring-2 focus-visible:ring-blue focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
            'data-[state=open]:brightness-110',
          )}
        >
          <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="shrink-0">
            <path
              d="M8 3v10M3 8h10"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
            />
          </svg>
          {variant === 'header' ? (
            <>
              <span className="hidden sm:inline">Utwórz</span>
              <span className="hidden sm:inline">
                <Chevron />
              </span>
            </>
          ) : null}
        </button>
      </M.Trigger>
      <M.Portal>
        <M.Content
          align="end"
          side={variant === 'fab' ? 'top' : 'bottom'}
          sideOffset={variant === 'fab' ? 10 : 6}
          collisionPadding={8}
          className="ap-pop z-[60] w-72 rounded-lg border border-line bg-bg p-1 shadow-[0_12px_32px_-8px_rgba(9,30,66,.35),0_0_0_1px_rgba(9,30,66,.04)] outline-none [--radix-popover-content-transform-origin:var(--radix-dropdown-menu-content-transform-origin)]"
        >
          <M.Label className="px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-sub uppercase">
            Utwórz
          </M.Label>
          <Item
            icon={Icons.list}
            label="Zadanie"
            description={projectKey ? `W projekcie ${projectKey}` : 'Dla osoby lub agenta'}
            shortcut="C"
            onSelect={() => openCreate({ projectKey })}
          />
          <Item
            icon={Icons.note}
            label="Notatka"
            description={projectKey ? `W projekcie ${projectKey}` : 'Dokument w markdown'}
            busy={createNote.isPending}
            onSelect={newNote}
          />
          <Item
            icon={Icons.diagram}
            label="Diagram"
            description="Schemat, przepływ albo architektura"
            onSelect={() => openPage('diagram')}
          />
          <Item
            icon={Icons.folder}
            label="Projekt"
            description="Tablica, zespół i lider"
            onSelect={() => openPage('project')}
          />
          {me.role === 'admin' ? (
            <>
              <M.Separator className="mx-1 my-1 h-px bg-line" />
              <M.Label className="px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-sub uppercase">
                Administracja
              </M.Label>
              <Item
                icon={Icons.bot}
                label="Agent"
                description="Konto AI z kluczem API"
                onSelect={() => openPage('agent')}
              />
              <Item
                icon={Icons.users}
                label="Konto użytkownika"
                description="Z hasłem tymczasowym, bez e-maila"
                onSelect={() => openPage('user')}
              />
              <Item
                icon={Icons.mail}
                label="Zaproszenie"
                description="Nowy użytkownik przez e-mail"
                onSelect={() => openPage('invite')}
              />
            </>
          ) : null}
          {createNote.error ? (
            <p className="px-2 py-1.5 text-xs text-red">{createNote.error.message}</p>
          ) : null}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
