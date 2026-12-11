'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import { useOpenTask } from '@/components/task-ui';
import { Alert, Button, ConfirmDialog, cx, Lozenge, Spinner } from '@/components/ui';
import { ago, Markdown, Person } from '@/components/work';
import { artifactRawUrl, fmtBytes, useArtifact, useDeleteArtifact } from '@/lib/artifacts';

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('pl-PL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const WIDTHS = [
  { id: 'full', label: 'Pełna szerokość', px: null },
  { id: 'desktop', label: 'Laptop (1024 px)', px: 1024 },
  { id: 'mobile', label: 'Telefon (390 px)', px: 390 },
] as const;
type Width = (typeof WIDTHS)[number]['id'];

export function ArtifactView({ artifactKey }: { artifactKey: string }) {
  const q = useArtifact(artifactKey);
  const router = useRouter();
  const openTask = useOpenTask();
  const del = useDeleteArtifact();
  const [version, setVersion] = useState<number | null>(null);
  const [width, setWidth] = useState<Width>('full');
  const [details, setDetails] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);

  if (q.isPending)
    return (
      <p className="flex items-center gap-2 p-6 text-sub">
        <Spinner /> Ładowanie artefaktu…
      </p>
    );
  if (q.error)
    return (
      <div className="space-y-3 p-6">
        <Alert>{q.error.message}</Alert>
        <Link href="/artifacts" className="text-blue hover:underline">
          Wróć do listy artefaktów
        </Link>
      </div>
    );

  const a = q.data;
  const v = version ?? a.version;
  const current = v === a.version;
  const src = artifactRawUrl(a.key, v);
  const px = WIDTHS.find((w) => w.id === width)?.px ?? null;
  const ver = a.versions.find((x) => x.version === v);

  return (
    <div className="flex h-[calc(100dvh-5.5rem)] min-h-[520px] flex-col">
      <div className="mb-3 flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] text-sub">
            <Link href="/artifacts" className="hover:text-blue hover:underline">
              Artefakty
            </Link>
            <span aria-hidden>/</span>
            <span className="font-mono">{a.key}</span>
            {a.project ? (
              <>
                <span aria-hidden>·</span>
                <Link href={`/projects/${a.project.key}`} className="hover:text-blue hover:underline">
                  {a.project.key} {a.project.name}
                </Link>
              </>
            ) : null}
            {a.task ? (
              <>
                <span aria-hidden>·</span>
                <button
                  type="button"
                  className="cursor-pointer font-mono hover:text-blue hover:underline"
                  onClick={() => openTask(a.task!.key)}
                  title={a.task.title}
                >
                  {a.task.key}
                </button>
              </>
            ) : null}
          </p>
          <h1 className="truncate text-xl leading-tight font-semibold tracking-[-0.01em]">{a.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {a.versions.length > 1 ? (
            <Picker
              variant="filter"
              aria-label="Wersja"
              prefix="Wersja"
              value={String(v)}
              onChange={(x) => setVersion(Number(x) === a.version ? null : Number(x))}
              options={a.versions.map((x) => ({
                value: String(x.version),
                label: `v${x.version}`,
                hint: `${ago(x.createdAt)}${x.version === a.version ? ' · bieżąca' : ''}`,
              }))}
            />
          ) : null}
          <fieldset
            className="flex rounded-[3px] border-0 bg-soft p-0.5 max-md:hidden"
            aria-label="Szerokość podglądu"
          >
            {WIDTHS.map((w) => (
              <button
                key={w.id}
                type="button"
                aria-pressed={width === w.id}
                title={w.label}
                onClick={() => setWidth(w.id)}
                className={cx(
                  'h-7 cursor-pointer rounded-[3px] px-2 text-xs font-medium',
                  width === w.id ? 'bg-bg text-ink shadow-sm' : 'text-sub hover:text-ink',
                )}
              >
                {w.id === 'full' ? 'Pełna' : w.id === 'desktop' ? '1024' : '390'}
              </button>
            ))}
          </fieldset>
          <Button variant="subtle" onClick={() => setReload((n) => n + 1)} title="Uruchom stronę ponownie">
            {Icons.refresh}
            <span className="sr-only">Odśwież podgląd</span>
          </Button>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-[3px] px-3 font-medium hover:bg-hover max-md:h-10 max-md:px-2.5"
          >
            {Icons.external} <span className="max-sm:sr-only">Otwórz</span>
          </a>
          <a
            href={artifactRawUrl(a.key, v, true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-[3px] px-3 font-medium hover:bg-hover max-md:h-10 max-md:px-2.5"
          >
            {Icons.download} <span className="max-sm:sr-only">Pobierz</span>
          </a>
          <Button
            variant={details ? 'default' : 'subtle'}
            onClick={() => setDetails((d) => !d)}
            aria-expanded={details}
          >
            {Icons.info} <span className="max-sm:sr-only">Szczegóły</span>
          </Button>
        </div>
      </div>

      {!current ? (
        <div className="mb-2 flex items-center gap-2 rounded-md bg-amberbg px-3 py-1.5 text-[13px]">
          Oglądasz wersję v{v} z {ver ? fmtWhen(ver.createdAt) : '—'}.
          <button
            type="button"
            className="cursor-pointer font-medium text-blue hover:underline"
            onClick={() => setVersion(null)}
          >
            Pokaż bieżącą (v{a.version})
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-w-0 flex-1 justify-center overflow-auto rounded-lg border border-line bg-side max-md:-mx-4 max-md:rounded-none max-md:border-x-0">
          <iframe
            key={`${src}#${reload}`}
            title={`${a.key} ${a.title}`}
            src={src}
            // Bez allow-same-origin: strona nie ma dostępu do ciasteczek ani API aplikacji.
            sandbox="allow-scripts allow-modals"
            referrerPolicy="no-referrer"
            className="h-full border-0 bg-white"
            style={{ width: px ? `${px}px` : '100%', maxWidth: '100%' }}
          />
        </div>

        {details ? (
          <button
            type="button"
            aria-label="Zamknij szczegóły"
            onClick={() => setDetails(false)}
            className="fixed inset-0 z-30 bg-[rgba(9,30,66,.45)] lg:hidden"
          />
        ) : null}
        {details ? (
          <aside
            className="w-72 shrink-0 overflow-auto max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:max-h-[75dvh] max-lg:w-auto max-lg:rounded-t-2xl max-lg:border-t max-lg:border-line max-lg:bg-bg max-lg:px-4 max-lg:pt-5 max-lg:pb-[calc(16px+env(safe-area-inset-bottom))] max-lg:shadow-[0_-8px_24px_rgba(9,30,66,.2)]"
            aria-label="Szczegóły artefaktu"
          >
            <div className="mb-4">
              <Person p={a.createdBy} />
            </div>
            <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
              <dt className="text-sub">Utworzono</dt>
              <dd>{fmtWhen(a.createdAt)}</dd>
              <dt className="text-sub">Zmieniono</dt>
              <dd>
                {ago(a.updatedAt)}
                {a.updatedBy && a.updatedBy.id !== a.createdBy?.id ? ` · ${a.updatedBy.name}` : ''}
              </dd>
              <dt className="text-sub">Rozmiar</dt>
              <dd>{fmtBytes(ver?.size ?? a.size)}</dd>
              <dt className="text-sub">Wersje</dt>
              <dd>{a.versions.length}</dd>
            </dl>
            <h2 className="mb-1.5 text-xs font-semibold text-sub uppercase">Opis</h2>
            <div className="mb-5 text-[13px]">
              <Markdown empty="Bez opisu.">{a.description}</Markdown>
            </div>
            {a.versions.length > 1 ? (
              <>
                <h2 className="mb-1.5 text-xs font-semibold text-sub uppercase">Historia wersji</h2>
                <ol className="mb-5 grid gap-0.5">
                  {a.versions.map((x) => (
                    <li key={x.version}>
                      <button
                        type="button"
                        onClick={() => setVersion(x.version === a.version ? null : x.version)}
                        className={cx(
                          'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] hover:bg-hover',
                          x.version === v && 'bg-bluebg text-blue',
                        )}
                      >
                        <span className="font-semibold">v{x.version}</span>
                        <span className="truncate text-sub">{x.createdBy?.name ?? '—'}</span>
                        <span className="flex-1" />
                        <span className="text-xs whitespace-nowrap text-sub">{ago(x.createdAt)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            ) : null}
            <p className="mb-4 flex gap-2 rounded-md bg-soft px-2.5 py-2 text-xs leading-relaxed text-sub">
              <span className="mt-0.5">{Icons.lock}</span>
              Strona działa w piaskownicy: nie ma dostępu do Twojego konta, ciasteczek ani sieci.
            </p>
            {a.canDelete ? (
              <Button variant="subtle" className="text-red" onClick={() => setConfirm(true)}>
                {Icons.trash} Przenieś do kosza
              </Button>
            ) : null}
            {a.createdBy?.kind === 'agent' ? (
              <p className="mt-2">
                <Lozenge tone="agent">Utworzone przez agenta</Lozenge>
              </p>
            ) : null}
          </aside>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Przenieść ${a.key} do kosza?`}
        description={`„${a.title}” zniknie z listy artefaktów. Przez 30 dni możesz go przywrócić z Kosza.`}
        confirmLabel="Przenieś do kosza"
        busy={del.isPending}
        error={del.error?.message}
        onConfirm={() =>
          del.mutate(a.key, {
            onSuccess: () => {
              setConfirm(false);
              router.push('/artifacts');
            },
          })
        }
      />
    </div>
  );
}
