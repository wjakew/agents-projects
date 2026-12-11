'use client';

import * as DM from '@radix-ui/react-dropdown-menu';
import type { Editor } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../ui';
import { EIcons } from './icons';
import { SlashCommand, slashItems } from './slash';

export type UploadImage = (file: File) => Promise<{ url: string; name: string }>;

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? '⌘' : 'Ctrl+';
const SHIFT = MAC ? '⇧' : 'Shift+';
const ALT = MAC ? '⌥' : 'Alt+';

/** Bezpieczne adresy linków: http(s), mailto, ścieżki względne i kotwice. */
function normalizeUrl(raw: string): string | null {
  const u = raw.trim();
  if (!u) return null;
  if (/^(https?:|mailto:)/i.test(u) || u.startsWith('/') || u.startsWith('#')) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null;
  return `https://${u}`;
}

function insertImages(
  editor: Editor,
  files: File[],
  upload: UploadImage,
  onBusy: (d: number) => void,
  pos?: number,
) {
  for (const file of files) {
    onBusy(1);
    upload(file)
      .then(({ url, name }) => {
        const content = { type: 'image', attrs: { src: url, alt: name } };
        if (pos !== undefined) editor.chain().focus().insertContentAt(pos, content).run();
        else editor.chain().focus().insertContent(content).run();
      })
      .catch((e: unknown) => window.alert(e instanceof Error ? e.message : 'Nie udało się wysłać obrazu'))
      .finally(() => onBusy(-1));
  }
}

const imageFiles = (list: FileList | null | undefined) =>
  Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));

/**
 * Edytor WYSIWYG zapisujący markdown (Tiptap + @tiptap/markdown, ADR-016).
 * value jest wczytywane przy starcie i przy zmianach z zewnątrz, gdy użytkownik akurat nie pisze
 * (syncBlocked: rodzic ma niezapisane zmiany). onChange dostaje markdown tylko po zmianach użytkownika,
 * więc otwarcie notatki nigdy nie zmienia jej treści.
 */
export function RichEditor({
  value,
  onChange,
  editable = true,
  syncBlocked = false,
  uploadImage,
  autoFocus = false,
  onEditor,
  placeholder = 'Pisz albo wpisz „/”, aby wstawić blok…',
  toolbarClassName,
  ariaLabel = 'Treść',
}: {
  value: string;
  onChange?: (markdown: string) => void;
  editable?: boolean;
  syncBlocked?: boolean;
  uploadImage?: UploadImage;
  autoFocus?: boolean;
  onEditor?: (editor: Editor | null) => void;
  placeholder?: string;
  /** Klasy paska narzędzi (np. sticky z odstępem od góry). */
  toolbarClassName?: string;
  ariaLabel?: string;
}) {
  const [uploading, setUploading] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastEmitted = useRef(value);
  const refs = useRef({ onChange, uploadImage, setLinkOpen });
  refs.current = { onChange, uploadImage, setLinkOpen };
  const editorRef = useRef<Editor | null>(null);
  const busy = (d: number) => setUploading((n) => n + d);
  const pickImage = () => fileInput.current?.click();

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        // Podkreślenie nie istnieje w markdown: wyłączone, żeby nie gubić formatowania przy zapisie.
        underline: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: 'https',
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      Image.configure({ inline: false, allowBase64: false }),
      Placeholder.configure({
        placeholder: ({ node }) =>
          node.type.name === 'heading' ? `Nagłówek ${node.attrs.level}` : placeholder,
      }),
      CharacterCount,
      Markdown.configure({ indentation: { style: 'space', size: 2 } }),
      SlashCommand(() =>
        slashItems(() => {
          if (refs.current.uploadImage) fileInput.current?.click();
          else window.alert('Obrazy można dodać po zapisaniu.');
        }).filter((i) => i.title !== 'Obraz' || !!refs.current.uploadImage),
      ),
    ],
    [placeholder],
  );

  const editor = useEditor(
    {
      extensions,
      content: value,
      contentType: 'markdown',
      editable,
      autofocus: autoFocus ? 'end' : false,
      immediatelyRender: false,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: {
          class: 'ap-prose md',
          'aria-label': ariaLabel,
          'aria-multiline': 'true',
          role: 'textbox',
        },
        handleKeyDown: (_view, e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            refs.current.setLinkOpen(true);
            return true;
          }
          return false;
        },
        handlePaste: (_view, e) => {
          const files = imageFiles(e.clipboardData?.files);
          const up = refs.current.uploadImage;
          if (!files.length || !up || !editorRef.current) return false;
          e.preventDefault();
          insertImages(editorRef.current, files, up, busy);
          return true;
        },
        handleDrop: (view, e) => {
          const files = imageFiles(e.dataTransfer?.files);
          const up = refs.current.uploadImage;
          if (!files.length || !up || !editorRef.current) return false;
          e.preventDefault();
          const pos = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
          insertImages(editorRef.current, files, up, busy, pos);
          return true;
        },
      },
      onUpdate: ({ editor: ed }) => {
        // Puste akapity na końcu nie mają znaczenia w markdown: bez nich treść nie „rośnie” od samego Entera.
        const md = ed.getMarkdown().replace(/\s+$/, '');
        lastEmitted.current = md;
        refs.current.onChange?.(md);
      },
    },
    [extensions],
  );
  editorRef.current = editor;

  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  // Zmiana z zewnątrz (agent, druga karta, przywrócona wersja): podmień treść, gdy nie ma lokalnych zmian.
  useEffect(() => {
    if (!editor || value === lastEmitted.current || syncBlocked || editor.isFocused) return;
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
    lastEmitted.current = value;
  }, [editor, value, syncBlocked]);

  if (!editor) return <div className="ap-prose md min-h-40 animate-pulse rounded bg-soft/40" />;

  return (
    <div className="ap-editor">
      {editable ? (
        <>
          <Toolbar
            editor={editor}
            onImage={uploadImage ? pickImage : undefined}
            onLink={() => setLinkOpen(true)}
            uploading={uploading}
            className={toolbarClassName}
          />
          <SelectionMenu editor={editor} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            hidden
            onChange={(e) => {
              const files = imageFiles(e.target.files);
              if (files.length && uploadImage) insertImages(editor, files, uploadImage, busy);
              e.target.value = '';
            }}
          />
        </>
      ) : null}
      <EditorContent editor={editor} />
    </div>
  );
}

// ---------- Pasek narzędzi ----------

function TB({
  label,
  shortcut,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      // Nie zabieraj fokusu edytorowi: zaznaczenie zostaje.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx(
        'grid size-7 shrink-0 cursor-pointer place-items-center rounded text-sub transition-colors hover:bg-hover hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent max-md:size-10',
        active && 'bg-bluebg text-blue hover:bg-bluebg hover:text-blue',
      )}
    >
      {children}
    </button>
  );
}

const Sep = () => <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line" />;

const BLOCKS = [
  { id: 'p', label: 'Tekst', icon: EIcons.text, shortcut: `${MOD}${ALT}0` },
  { id: 'h1', label: 'Nagłówek 1', icon: EIcons.h1, shortcut: `${MOD}${ALT}1` },
  { id: 'h2', label: 'Nagłówek 2', icon: EIcons.h2, shortcut: `${MOD}${ALT}2` },
  { id: 'h3', label: 'Nagłówek 3', icon: EIcons.h3, shortcut: `${MOD}${ALT}3` },
  { id: 'code', label: 'Blok kodu', icon: EIcons.codeBlock, shortcut: `${MOD}${ALT}C` },
] as const;
type BlockId = (typeof BLOCKS)[number]['id'];

function setBlock(editor: Editor, id: BlockId) {
  const c = editor.chain().focus();
  if (id === 'p') c.setParagraph().run();
  else if (id === 'code') c.toggleCodeBlock().run();
  else c.setHeading({ level: Number(id[1]) as 1 | 2 | 3 }).run();
}

function Toolbar({
  editor,
  onImage,
  onLink,
  uploading,
  className,
}: {
  editor: Editor;
  onImage?: () => void;
  onLink: () => void;
  uploading: number;
  className?: string;
}) {
  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: (e.isActive('heading', { level: 1 })
        ? 'h1'
        : e.isActive('heading', { level: 2 })
          ? 'h2'
          : e.isActive('heading', { level: 3 })
            ? 'h3'
            : e.isActive('codeBlock')
              ? 'code'
              : 'p') as BlockId,
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      table: e.isActive('table'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const block = BLOCKS.find((b) => b.id === st.block) ?? BLOCKS[0];
  const c = () => editor.chain().focus();
  return (
    <div
      role="toolbar"
      aria-label="Formatowanie"
      className={cx(
        'z-10 -mx-1 mb-3 flex items-center gap-0.5 overflow-x-auto border-b border-line bg-bg/95 px-1 py-1 backdrop-blur [scrollbar-width:none]',
        className,
      )}
    >
      <DM.Root modal={false}>
        <DM.Trigger
          onMouseDown={(e) => e.preventDefault()}
          className="inline-flex h-7 w-[132px] max-md:h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2 text-[13px] text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue data-[state=open]:bg-hover"
          aria-label="Rodzaj bloku"
        >
          <span className="text-sub">{block.icon}</span>
          <span className="flex-1 truncate text-left">{block.label}</span>
          <svg viewBox="0 0 16 16" width={12} height={12} aria-hidden className="opacity-60">
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth={1.6} />
          </svg>
        </DM.Trigger>
        <DM.Portal>
          <DM.Content
            align="start"
            sideOffset={4}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              editor.commands.focus();
            }}
            className="ap-pop z-[60] min-w-52 rounded-md border border-line bg-bg p-1 shadow-lg"
          >
            {BLOCKS.map((b) => (
              <DM.Item
                key={b.id}
                onSelect={() => setBlock(editor, b.id)}
                className={cx(
                  'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-hover',
                  b.id === st.block && 'text-blue',
                )}
              >
                <span className="text-sub">{b.icon}</span>
                <span className="flex-1">{b.label}</span>
                <kbd className="text-[11px] text-sub">{b.shortcut}</kbd>
              </DM.Item>
            ))}
          </DM.Content>
        </DM.Portal>
      </DM.Root>
      <Sep />
      <TB label="Pogrubienie" shortcut={`${MOD}B`} active={st.bold} onClick={() => c().toggleBold().run()}>
        {EIcons.bold}
      </TB>
      <TB label="Kursywa" shortcut={`${MOD}I`} active={st.italic} onClick={() => c().toggleItalic().run()}>
        {EIcons.italic}
      </TB>
      <TB
        label="Przekreślenie"
        shortcut={`${MOD}${SHIFT}S`}
        active={st.strike}
        onClick={() => c().toggleStrike().run()}
      >
        {EIcons.strike}
      </TB>
      <TB label="Kod w tekście" shortcut={`${MOD}E`} active={st.code} onClick={() => c().toggleCode().run()}>
        {EIcons.code}
      </TB>
      <TB label="Link" shortcut={`${MOD}K`} active={st.link} onClick={onLink}>
        {EIcons.link}
      </TB>
      <Sep />
      <TB
        label="Lista punktowana"
        shortcut={`${MOD}${SHIFT}8`}
        active={st.bullet}
        onClick={() => c().toggleBulletList().run()}
      >
        {EIcons.bullet}
      </TB>
      <TB
        label="Lista numerowana"
        shortcut={`${MOD}${SHIFT}7`}
        active={st.ordered}
        onClick={() => c().toggleOrderedList().run()}
      >
        {EIcons.ordered}
      </TB>
      <TB
        label="Lista zadań"
        shortcut={`${MOD}${SHIFT}9`}
        active={st.task}
        onClick={() => c().toggleTaskList().run()}
      >
        {EIcons.task}
      </TB>
      <TB
        label="Cytat"
        shortcut={`${MOD}${SHIFT}B`}
        active={st.quote}
        onClick={() => c().toggleBlockquote().run()}
      >
        {EIcons.quote}
      </TB>
      <Sep />
      <TB
        label="Tabela"
        active={st.table}
        onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
        disabled={st.table}
      >
        {EIcons.table}
      </TB>
      {onImage ? (
        <TB label="Obraz (albo wklej lub upuść plik)" onClick={onImage}>
          {EIcons.image}
        </TB>
      ) : null}
      <TB label="Separator" onClick={() => c().setHorizontalRule().run()}>
        {EIcons.divider}
      </TB>
      {st.table ? (
        <>
          <Sep />
          <span className="px-1 text-[11px] font-semibold tracking-wide text-sub uppercase">Tabela</span>
          <TB label="Wiersz powyżej" onClick={() => c().addRowBefore().run()}>
            {EIcons.rowAbove}
          </TB>
          <TB label="Wiersz poniżej" onClick={() => c().addRowAfter().run()}>
            {EIcons.rowBelow}
          </TB>
          <TB label="Kolumna z lewej" onClick={() => c().addColumnBefore().run()}>
            {EIcons.colLeft}
          </TB>
          <TB label="Kolumna z prawej" onClick={() => c().addColumnAfter().run()}>
            {EIcons.colRight}
          </TB>
          <TB label="Usuń wiersz" onClick={() => c().deleteRow().run()}>
            {EIcons.rowDelete}
          </TB>
          <TB label="Usuń kolumnę" onClick={() => c().deleteColumn().run()}>
            {EIcons.colDelete}
          </TB>
          <TB label="Wiersz nagłówka" onClick={() => c().toggleHeaderRow().run()}>
            {EIcons.header}
          </TB>
          <TB label="Usuń tabelę" onClick={() => c().deleteTable().run()}>
            {EIcons.trash}
          </TB>
        </>
      ) : null}
      <span className="flex-1" />
      {uploading ? (
        <span className="flex shrink-0 items-center gap-1.5 px-2 text-xs text-sub">
          <span className="size-3 animate-spin rounded-full border-2 border-line border-t-blue" />
          Wysyłanie obrazu…
        </span>
      ) : null}
      <TB label="Cofnij" shortcut={`${MOD}Z`} disabled={!st.canUndo} onClick={() => c().undo().run()}>
        {EIcons.undo}
      </TB>
      <TB label="Ponów" shortcut={`${MOD}${SHIFT}Z`} disabled={!st.canRedo} onClick={() => c().redo().run()}>
        {EIcons.redo}
      </TB>
    </div>
  );
}

// ---------- Menu przy zaznaczeniu i edycja linku ----------

function SelectionMenu({
  editor,
  linkOpen,
  setLinkOpen,
}: {
  editor: Editor;
  linkOpen: boolean;
  setLinkOpen: (o: boolean) => void;
}) {
  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      href: (e.getAttributes('link').href as string | undefined) ?? '',
    }),
  });
  const c = () => editor.chain().focus();
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="selectionMenu"
      shouldShow={({ editor: e, state, from, to }) => {
        if (!e.isEditable) return false;
        if (linkOpen) return true;
        const empty = from === to || state.selection.empty;
        // Nie pokazuj nad obrazami, w blokach kodu i przy zaznaczeniu komórek tabeli.
        const node = (state.selection as { node?: { type: { name: string } } }).node;
        return !empty && !node && !e.isActive('codeBlock') && !('$anchorCell' in state.selection);
      }}
      className="ap-pop z-[55] flex items-center gap-0.5 rounded-md border border-line bg-bg p-1 shadow-lg"
    >
      {linkOpen ? (
        <LinkForm
          initial={st.href}
          onDone={() => setLinkOpen(false)}
          onApply={(href) => {
            const url = normalizeUrl(href);
            if (!url) {
              c().extendMarkRange('link').unsetLink().run();
              return;
            }
            const { empty } = editor.state.selection;
            if (empty && !st.link)
              c()
                .insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
                .run();
            else c().extendMarkRange('link').setLink({ href: url }).run();
          }}
          onRemove={st.link ? () => c().extendMarkRange('link').unsetLink().run() : undefined}
        />
      ) : (
        <>
          <TB
            label="Pogrubienie"
            shortcut={`${MOD}B`}
            active={st.bold}
            onClick={() => c().toggleBold().run()}
          >
            {EIcons.bold}
          </TB>
          <TB
            label="Kursywa"
            shortcut={`${MOD}I`}
            active={st.italic}
            onClick={() => c().toggleItalic().run()}
          >
            {EIcons.italic}
          </TB>
          <TB label="Przekreślenie" active={st.strike} onClick={() => c().toggleStrike().run()}>
            {EIcons.strike}
          </TB>
          <TB
            label="Kod w tekście"
            shortcut={`${MOD}E`}
            active={st.code}
            onClick={() => c().toggleCode().run()}
          >
            {EIcons.code}
          </TB>
          <Sep />
          <TB label="Link" shortcut={`${MOD}K`} active={st.link} onClick={() => setLinkOpen(true)}>
            {EIcons.link}
          </TB>
          {st.link ? (
            <a
              href={st.href}
              target="_blank"
              rel="noopener noreferrer"
              className="max-w-48 truncate px-1.5 text-xs text-blue hover:underline"
            >
              {st.href}
            </a>
          ) : null}
        </>
      )}
    </BubbleMenu>
  );
}

function LinkForm({
  initial,
  onApply,
  onRemove,
  onDone,
}: {
  initial: string;
  onApply: (href: string) => void;
  onRemove?: () => void;
  onDone: () => void;
}) {
  const [href, setHref] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(href);
        onDone();
      }}
    >
      <input
        ref={input}
        aria-label="Adres linku"
        placeholder="Wklej adres i naciśnij Enter"
        value={href}
        onChange={(e) => setHref(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onDone();
          }
        }}
        onBlur={onDone}
        className="h-7 w-64 rounded border border-line bg-bg px-2 text-[13px] outline-none focus:border-blue max-md:h-10 max-md:w-full max-md:text-base"
      />
      {onRemove ? (
        <TB
          label="Usuń link"
          onClick={() => {
            onRemove();
            onDone();
          }}
        >
          {EIcons.unlink}
        </TB>
      ) : null}
    </form>
  );
}

// ---------- Spis treści ----------

export interface OutlineItem {
  level: number;
  text: string;
  pos: number;
}

/**
 * Wartość wyliczana z dokumentu: liczona od razu po pojawieniu się edytora i po każdej zmianie treści.
 * Rodzic renderuje się ponownie tylko wtedy, gdy wynik naprawdę się zmienił.
 */
function useDerived<T>(editor: Editor | null, compute: (e: Editor) => T, initial: T): T {
  const [value, setValue] = useState(initial);
  const last = useRef(JSON.stringify(initial));
  const fn = useRef(compute);
  fn.current = compute;
  useEffect(() => {
    if (!editor) return;
    const run = () => {
      const v = fn.current(editor);
      const json = JSON.stringify(v);
      if (json !== last.current) {
        last.current = json;
        setValue(v);
      }
    };
    run();
    editor.on('update', run);
    editor.on('create', run);
    return () => {
      editor.off('update', run);
      editor.off('create', run);
    };
  }, [editor]);
  return value;
}

/** Nagłówki dokumentu do spisu treści. */
export function useOutline(editor: Editor | null): OutlineItem[] {
  return useDerived(
    editor,
    (e) => {
      const out: OutlineItem[] = [];
      e.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') out.push({ level: node.attrs.level, text: node.textContent, pos });
        return node.type.name !== 'heading';
      });
      return out;
    },
    [],
  );
}

/** Liczba słów i znaków (CharacterCount). */
export function useCounts(editor: Editor | null) {
  return useDerived(
    editor,
    (e) => ({
      words: e.storage.characterCount.words() as number,
      chars: e.storage.characterCount.characters() as number,
    }),
    { words: 0, chars: 0 },
  );
}

export function scrollToHeading(editor: Editor, pos: number) {
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: 'smooth', block: 'start' });
  editor
    .chain()
    .setTextSelection(pos + 1)
    .run();
}
