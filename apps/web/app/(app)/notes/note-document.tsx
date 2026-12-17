'use client';

import type { NoteDto } from '@ap/shared';
import * as DM from '@radix-ui/react-dropdown-menu';
import type { Editor } from '@tiptap/core';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AskAgentButton } from '@/components/assistant/ask-agent';
import { Comments } from '@/components/comments';
import { EIcons } from '@/components/editor/icons';
import {
  type OutlineItem,
  RichEditor,
  scrollToHeading,
  useCounts,
  useOutline,
} from '@/components/editor/rich-editor';
import { HistoryButton } from '@/components/history';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import { Alert, Button, ConfirmDialog, cx, Modal, Spinner } from '@/components/ui';
import {
  Attachments,
  ago,
  Person,
  projectOptions,
  SectionLabel,
  useCanDelete,
  useCanWrite,
} from '@/components/work';
import { ApiError } from '@/lib/api';
import { uploadFile, useCreateNote, useDelete, useProjects, useUpdateNote } from '@/lib/queries';

type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

/**
 * Autozapis treści: 1 s po ostatniej zmianie, jedno żądanie naraz, kolejne zmiany czekają na odpowiedź.
 * Przy zamknięciu notatki niezapisana treść idzie żądaniem keepalive.
 */
function useAutosave(note: NoteDto) {
  const update = useUpdateNote(note.key);
  const mutate = useRef(update.mutateAsync);
  mutate.current = update.mutateAsync;
  const saved = useRef(note.body);
  const draft = useRef(note.body);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState<string | null>(null);

  // Zmiana z serwera przy braku lokalnych zmian (agent, inna karta, przywrócona wersja).
  useEffect(() => {
    if (draft.current === saved.current && !inFlight.current) {
      saved.current = note.body;
      draft.current = note.body;
    }
  }, [note.body]);

  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    if (inFlight.current || draft.current === saved.current) return;
    inFlight.current = true;
    setStatus('saving');
    const body = draft.current;
    try {
      await mutate.current({ body });
      saved.current = body;
      setError(null);
    } catch (e) {
      inFlight.current = false;
      setStatus('error');
      setError(e instanceof Error ? e.message : 'Nie udało się zapisać');
      return;
    }
    inFlight.current = false;
    if (draft.current !== saved.current) return flush();
    setStatus('saved');
  }, []);

  const change = useCallback(
    (md: string) => {
      draft.current = md;
      setStatus(md === saved.current ? 'saved' : 'dirty');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 1000);
    },
    [flush],
  );

  // Zamknięcie notatki albo karty: wyślij resztę, ostrzeż przed wyjściem z niezapisanymi zmianami.
  useEffect(() => {
    const key = note.key;
    const warn = (e: BeforeUnloadEvent) => {
      if (draft.current !== saved.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      clearTimeout(timer.current);
      if (draft.current !== saved.current && !inFlight.current)
        void fetch(`/api/v1/notes/${key}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: draft.current }),
          credentials: 'same-origin',
          keepalive: draft.current.length < 60_000,
        });
    };
  }, [note.key]);

  return { status, error, change, flush, draft };
}

function SaveIndicator({
  status,
  error,
  onRetry,
}: {
  status: SaveStatus;
  error: string | null;
  onRetry: () => void;
}) {
  if (status === 'error')
    return (
      <button
        type="button"
        onClick={onRetry}
        title={error ?? undefined}
        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded px-2 text-xs font-medium text-red hover:bg-redbg"
      >
        <span className="size-1.5 rounded-full bg-red" /> Nie zapisano · ponów
      </button>
    );
  return (
    <span aria-live="polite" className="inline-flex h-7 items-center gap-1.5 px-1 text-xs text-sub">
      {status === 'saving' ? (
        <>
          <span className="size-3 animate-spin rounded-full border-2 border-line border-t-blue" />{' '}
          Zapisywanie…
        </>
      ) : status === 'dirty' ? (
        <>
          <span className="size-1.5 rounded-full bg-amber" /> Niezapisane zmiany
        </>
      ) : (
        <>
          <span className="text-green [&_svg]:size-3.5">{Icons.check}</span> Zapisano
        </>
      )}
    </span>
  );
}

/** Tytuł rośnie razem z treścią; Enter przechodzi do edytora. */
function TitleField({
  note,
  editable,
  autoFocus,
  onEnter,
}: {
  note: NoteDto;
  editable: boolean;
  autoFocus: boolean;
  onEnter: () => void;
}) {
  const update = useUpdateNote(note.key);
  const [title, setTitle] = useState(note.title);
  const ref = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (document.activeElement !== ref.current) setTitle(note.title);
  }, [note.title]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  });
  useEffect(() => {
    if (autoFocus) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [autoFocus]);
  const save = (t: string) => {
    clearTimeout(timer.current);
    const v = t.trim();
    if (v && v !== note.title) update.mutate({ title: v });
  };
  return (
    <>
      <textarea
        ref={ref}
        rows={1}
        aria-label="Tytuł notatki"
        placeholder="Bez tytułu"
        value={title}
        readOnly={!editable}
        maxLength={200}
        onChange={(e) => {
          const v = e.target.value.replace(/\n/g, ' ');
          setTitle(v);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => save(v), 800);
        }}
        onBlur={() => {
          if (!title.trim()) setTitle(note.title);
          else save(title);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save(title);
            onEnter();
          }
        }}
        className="block w-full resize-none overflow-hidden bg-transparent text-[30px] leading-[1.2] font-semibold tracking-[-0.02em] outline-none placeholder:text-sub/60"
      />
      {update.error ? <Alert>{update.error.message}</Alert> : null}
    </>
  );
}

function MenuItem({
  icon,
  children,
  onSelect,
  danger,
  hint,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  hint?: ReactNode;
}) {
  return (
    <DM.Item
      onSelect={onSelect}
      className={cx(
        'flex cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-hover',
        danger && 'text-red data-[highlighted]:bg-redbg',
      )}
    >
      <span className={cx('grid w-4 place-items-center [&_svg]:size-4', danger ? 'text-red' : 'text-sub')}>
        {icon}
      </span>
      <span className="flex-1">{children}</span>
      {hint ? <span className="text-xs text-sub">{hint}</span> : null}
    </DM.Item>
  );
}

function MoveDialog({
  note,
  open,
  onOpenChange,
}: {
  note: NoteDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const projects = useProjects();
  const update = useUpdateNote(note.key);
  const [target, setTarget] = useState(note.project?.key ?? '');
  useEffect(() => {
    if (open) setTarget(note.project?.key ?? '');
  }, [open, note.project?.key]);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      icon={Icons.folder}
      title={`Przenieś ${note.key}`}
      description="Klucz notatki, komentarze, załączniki i historia zostają bez zmian."
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button
            variant="primary"
            busy={update.isPending}
            disabled={target === (note.project?.key ?? '')}
            onClick={() =>
              update.mutate({ projectKey: target || null }, { onSuccess: () => onOpenChange(false) })
            }
          >
            Przenieś
          </Button>
        </>
      }
    >
      {update.error ? <Alert>{update.error.message}</Alert> : null}
      <Picker
        aria-label="Projekt docelowy"
        searchable
        searchPlaceholder="Szukaj projektu…"
        value={target}
        onChange={setTarget}
        options={[
          { value: '', label: 'Bez projektu', hint: 'samodzielna' },
          ...projectOptions(projects.data?.filter((p) => p.status === 'active')),
        ]}
      />
    </Modal>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'notatka';

function Outline({ editor, items }: { editor: Editor | null; items: OutlineItem[] }) {
  if (!editor || items.length < 2) return null;
  const min = Math.min(...items.map((i) => i.level));
  return (
    <nav aria-label="Spis treści" className="mb-6">
      <div className="mb-2 text-[11px] font-semibold tracking-wide text-sub uppercase">Na tej stronie</div>
      <ul className="space-y-0.5 border-l border-line">
        {items.map((h) => (
          <li key={`${h.pos}-${h.text}`}>
            <button
              type="button"
              onClick={() => scrollToHeading(editor, h.pos)}
              style={{ paddingLeft: 10 + (h.level - min) * 12 }}
              className="-ml-px block w-full cursor-pointer truncate border-l border-transparent py-0.5 pr-1 text-left text-[13px] text-sub hover:border-blue hover:text-ink"
            >
              {h.text || 'Bez tytułu'}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 text-[13px]">
      <span className="shrink-0 text-sub">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  );
}

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('pl-PL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Dokument notatki: pasek z akcjami, tytuł, edytor WYSIWYG z autozapisem, szczegóły, pliki, komentarze. */
export function NoteDocument({
  note,
  focusTitle,
  onBack,
  onOpen,
}: {
  note: NoteDto;
  focusTitle: boolean;
  onBack: () => void;
  onOpen: (key: string) => void;
}) {
  const router = useRouter();
  const canWrite = useCanWrite();
  const canDelete = useCanDelete({ createdBy: note.createdBy?.id, leadId: null });
  const save = useAutosave(note);
  const update = useUpdateNote(note.key);
  const create = useCreateNote();
  const del = useDelete();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [mode, setMode] = useState<'rich' | 'source'>('rich');
  const [source, setSource] = useState('');
  const [seed, setSeed] = useState(note.body);
  // Nowa instancja edytora tylko po powrocie z trybu markdown.
  const [epoch, setEpoch] = useState(0);
  const [wide, setWide] = useState(false);
  const [moving, setMoving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const outline = useOutline(editor);
  const counts = useCounts(editor);
  useEffect(() => setWide(localStorage.getItem('ap:note-wide') === '1'), []);

  const upload = useCallback(
    async (file: File) => {
      const a = await uploadFile('note', note.key, file);
      return { url: a.url, name: a.fileName.replace(/\.[a-z0-9]+$/i, '') };
    },
    [note.key],
  );
  const toggleWide = () =>
    setWide((w) => {
      localStorage.setItem('ap:note-wide', w ? '0' : '1');
      return !w;
    });
  const switchMode = () => {
    if (mode === 'rich') {
      setSource(save.draft.current);
      setMode('source');
    } else {
      setSeed(save.draft.current);
      setEpoch((n) => n + 1);
      setMode('rich');
    }
  };
  const copyLink = async () => {
    await navigator.clipboard.writeText(`${window.location.origin}/notes?note=${note.key}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const duplicate = () =>
    create.mutate(
      {
        title: `${note.title} (kopia)`.slice(0, 200),
        body: save.draft.current,
        projectKey: note.project?.key ?? null,
      },
      { onSuccess: (n) => onOpen(n.key) },
    );
  const readMinutes = Math.max(1, Math.round(counts.words / 200));

  return (
    <div className="flex min-h-full flex-col">
      {/* Pasek dokumentu: ścieżka, stan zapisu, akcje. */}
      <div className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-1 border-b border-line bg-bg/95 px-3 backdrop-blur md:px-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Wróć do listy notatek"
          className="mr-1 grid size-7 cursor-pointer place-items-center rounded text-sub hover:bg-hover max-md:-ml-2 max-md:size-11 max-md:text-ink min-[900px]:hidden"
        >
          <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden>
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth={1.6} />
          </svg>
        </button>
        <nav aria-label="Ścieżka" className="flex min-w-0 items-center gap-1.5 text-[13px] text-sub">
          {note.project ? (
            <Link
              href={`/projects/${note.project.key}?tab=notes`}
              className="truncate rounded px-1 hover:bg-hover hover:text-ink"
              title={note.project.name}
            >
              {note.project.name}
            </Link>
          ) : (
            <span className="px-1">Bez projektu</span>
          )}
          <span aria-hidden>/</span>
          <span className="shrink-0 px-1 font-medium text-ink">{note.key}</span>
          {note.pinned ? (
            <span title="Przypięta" className="text-blue">
              <svg viewBox="0 0 16 16" width={13} height={13} aria-hidden>
                <path
                  d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6zM8 8.5V14"
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth={1.2}
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          ) : null}
        </nav>
        <span className="flex-1" />
        {canWrite ? <SaveIndicator status={save.status} error={save.error} onRetry={save.flush} /> : null}
        <AskAgentButton type="note" objectKey={note.key} className="h-7 text-[13px]" />
        <HistoryButton type="note" objectKey={note.key} className="h-7 px-2 text-[13px]" />
        <DM.Root modal={false}>
          <DM.Trigger
            aria-label="Więcej akcji"
            className="grid size-7 cursor-pointer place-items-center rounded text-sub outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-blue data-[state=open]:bg-hover max-md:size-11"
          >
            <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden>
              <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
              <circle cx="8" cy="8" r="1.3" fill="currentColor" />
              <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
            </svg>
          </DM.Trigger>
          <DM.Portal>
            <DM.Content
              align="end"
              sideOffset={4}
              className="ap-pop z-[60] min-w-60 rounded-md border border-line bg-bg p-1 shadow-lg"
            >
              {canWrite ? (
                <>
                  <MenuItem
                    icon={
                      <svg viewBox="0 0 16 16" aria-hidden>
                        <path
                          d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6zM8 8.5V14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.4}
                          strokeLinejoin="round"
                        />
                      </svg>
                    }
                    onSelect={() => update.mutate({ pinned: !note.pinned })}
                  >
                    {note.pinned ? 'Odepnij' : 'Przypnij na górze listy'}
                  </MenuItem>
                  <MenuItem icon={Icons.folder} onSelect={() => setMoving(true)}>
                    Przenieś do projektu…
                  </MenuItem>
                  <MenuItem icon={Icons.copy} onSelect={duplicate}>
                    Duplikuj
                  </MenuItem>
                  <DM.Separator className="my-1 h-px bg-line" />
                </>
              ) : null}
              <MenuItem icon={EIcons.link} onSelect={copyLink} hint={copied ? 'Skopiowano' : undefined}>
                Kopiuj link
              </MenuItem>
              <MenuItem
                icon={
                  <svg viewBox="0 0 16 16" aria-hidden>
                    <path
                      d="M8 2v8m-3-3 3 3 3-3M3 13h10"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.4}
                    />
                  </svg>
                }
                onSelect={() =>
                  download(`${note.key}-${slug(note.title)}.md`, `# ${note.title}\n\n${save.draft.current}\n`)
                }
              >
                Pobierz jako Markdown
              </MenuItem>
              <DM.Separator className="my-1 h-px bg-line" />
              {canWrite ? (
                <MenuItem
                  icon={EIcons.source}
                  onSelect={switchMode}
                  hint={mode === 'source' ? 'włączony' : undefined}
                >
                  {mode === 'rich' ? 'Edytuj jako Markdown' : 'Wróć do edytora wizualnego'}
                </MenuItem>
              ) : null}
              <MenuItem
                icon={
                  <svg viewBox="0 0 16 16" aria-hidden>
                    <path
                      d="M2 8h12M5 5 2 8l3 3m6-6 3 3-3 3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.4}
                    />
                  </svg>
                }
                onSelect={toggleWide}
                hint={wide ? 'włączona' : undefined}
              >
                Pełna szerokość
              </MenuItem>
              {canDelete ? (
                <>
                  <DM.Separator className="my-1 h-px bg-line" />
                  <MenuItem icon={Icons.trash} danger onSelect={() => setConfirmDelete(true)}>
                    Przenieś do kosza
                  </MenuItem>
                </>
              ) : null}
            </DM.Content>
          </DM.Portal>
        </DM.Root>
      </div>

      <div className="flex flex-1 justify-center gap-10 px-4 sm:px-5 md:px-10">
        <article
          className={cx('w-full min-w-0 pt-8 pb-16 max-md:pt-5', wide ? 'max-w-none' : 'max-w-[760px]')}
        >
          {create.error ? <Alert>{create.error.message}</Alert> : null}
          {note.pendingProposals ? (
            <Alert tone="amber">
              Agent zaproponował zmiany w tej notatce ({note.pendingProposals}).{' '}
              <Link href="/proposals" className="font-medium text-blue hover:underline">
                Przejrzyj propozycje
              </Link>
            </Alert>
          ) : null}
          <TitleField
            note={note}
            editable={canWrite}
            autoFocus={focusTitle && canWrite}
            onEnter={() => editor?.commands.focus('start')}
          />
          <div className="mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-sub">
            <Person p={note.updatedBy ?? note.createdBy} size={20} />
            <span title={fmtDateTime(note.updatedAt)}>zmieniono {ago(note.updatedAt)}</span>
            {editor && counts.words ? (
              <span>
                {counts.words} {counts.words === 1 ? 'słowo' : 'słów'} · {readMinutes} min czytania
              </span>
            ) : null}
          </div>
          {mode === 'rich' ? (
            <RichEditor
              key={epoch}
              value={save.status === 'saved' ? note.body : seed}
              onChange={save.change}
              editable={canWrite}
              syncBlocked={save.status !== 'saved'}
              uploadImage={canWrite ? upload : undefined}
              onEditor={setEditor}
              ariaLabel={`Treść notatki ${note.key}`}
              toolbarClassName="sticky top-12"
              placeholder={canWrite ? 'Pisz albo wpisz „/”, aby wstawić blok…' : 'Pusta notatka.'}
            />
          ) : (
            <div>
              <div className="sticky top-12 z-10 -mx-1 mb-3 flex items-center gap-2 border-b border-line bg-bg/95 px-1 py-1.5 text-xs text-sub backdrop-blur">
                <span className="font-medium text-ink">Markdown</span> Edycja źródła: zmiany zapisują się
                same.
                <span className="flex-1" />
                <Button variant="subtle" className="h-7 px-2 text-[13px]" onClick={switchMode}>
                  Edytor wizualny
                </Button>
              </div>
              <textarea
                aria-label="Treść notatki (markdown)"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value);
                  save.change(e.target.value);
                }}
                rows={Math.max(18, source.split('\n').length + 2)}
                spellCheck={false}
                className="w-full resize-none rounded-md border border-line bg-soft/40 p-4 font-mono text-[13px] leading-relaxed outline-none focus:border-blue"
              />
            </div>
          )}

          <div className="mt-10 border-t border-line pt-2">
            <SectionLabel>Załączniki ({note.attachments.length})</SectionLabel>
            <Attachments ownerType="note" ownerKey={note.key} items={note.attachments} />
            <SectionLabel>Komentarze ({note.comments})</SectionLabel>
            <Comments target={{ type: 'note', key: note.key }} />
          </div>
        </article>

        {/* Panel boczny na szerokich ekranach: spis treści i szczegóły. */}
        {wide ? null : (
          <aside className="hidden w-60 shrink-0 min-[1440px]:block">
            <div className="sticky top-20 pt-8">
              <Outline editor={editor} items={outline} />
              <div className="mb-2 text-[11px] font-semibold tracking-wide text-sub uppercase">Szczegóły</div>
              <div className="divide-y divide-line/60">
                <Detail label="Projekt">
                  {canWrite ? (
                    <button
                      type="button"
                      onClick={() => setMoving(true)}
                      className="cursor-pointer truncate rounded px-1 text-blue hover:bg-hover"
                    >
                      {note.project?.key ?? 'Brak'}
                    </button>
                  ) : (
                    (note.project?.key ?? 'Brak')
                  )}
                </Detail>
                <Detail label="Utworzył">
                  <Person p={note.createdBy} size={18} />
                </Detail>
                <Detail label="Utworzono">{fmtDateTime(note.createdAt)}</Detail>
                <Detail label="Zmieniono">{fmtDateTime(note.updatedAt)}</Detail>
                <Detail label="Słowa">{counts.words}</Detail>
                <Detail label="Znaki">{counts.chars}</Detail>
              </div>
            </div>
          </aside>
        )}
      </div>

      <MoveDialog note={note} open={moving} onOpenChange={setMoving} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Przenieść ${note.key} do kosza?`}
        description={`„${note.title}” zniknie z listy. Możesz ją przywrócić z kosza.`}
        confirmLabel="Przenieś do kosza"
        busy={del.isPending}
        error={del.error instanceof ApiError ? del.error.message : null}
        onConfirm={() =>
          del.mutate(`/notes/${note.key}`, {
            onSuccess: () => {
              setConfirmDelete(false);
              router.replace('/notes');
            },
          })
        }
      />
      {create.isPending ? (
        <div className="fixed right-6 bottom-6 z-50 flex items-center gap-2 rounded-md border border-line bg-bg px-3 py-2 text-[13px] shadow-lg max-md:inset-x-4 max-md:bottom-[calc(80px+env(safe-area-inset-bottom))]">
          <Spinner /> Tworzenie kopii…
        </div>
      ) : null}
    </div>
  );
}
