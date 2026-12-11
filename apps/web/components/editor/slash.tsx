'use client';

import { type Editor, Extension, type Range } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from '@tiptap/suggestion';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EIcons } from './icons';

/** Pozycja menu „/”: blok do wstawienia w miejscu kursora. */
export interface SlashItem {
  title: string;
  hint: string;
  icon: React.ReactNode;
  /** Dodatkowe słowa do wyszukiwania (bez polskich znaków też działają). */
  keywords: string;
  run: (editor: Editor, range: Range) => void;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/ł/g, 'l');

/** Bloki dostępne z menu „/”. Obraz wymaga wyboru pliku, dlatego jego akcja przychodzi z zewnątrz. */
export function slashItems(pickImage: (editor: Editor) => void): SlashItem[] {
  return [
    {
      title: 'Tekst',
      hint: 'Zwykły akapit',
      icon: EIcons.text,
      keywords: 'paragraph akapit',
      run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run(),
    },
    {
      title: 'Nagłówek 1',
      hint: 'Duży tytuł sekcji',
      icon: EIcons.h1,
      keywords: 'h1 heading tytul',
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run(),
    },
    {
      title: 'Nagłówek 2',
      hint: 'Średni nagłówek',
      icon: EIcons.h2,
      keywords: 'h2 heading',
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run(),
    },
    {
      title: 'Nagłówek 3',
      hint: 'Mały nagłówek',
      icon: EIcons.h3,
      keywords: 'h3 heading',
      run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run(),
    },
    {
      title: 'Lista punktowana',
      hint: 'Prosta lista',
      icon: EIcons.bullet,
      keywords: 'bullet ul lista',
      run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run(),
    },
    {
      title: 'Lista numerowana',
      hint: 'Kolejne kroki',
      icon: EIcons.ordered,
      keywords: 'ordered ol numbered',
      run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run(),
    },
    {
      title: 'Lista zadań',
      hint: 'Pola do odhaczania',
      icon: EIcons.task,
      keywords: 'todo checklist checkbox zadania',
      run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run(),
    },
    {
      title: 'Cytat',
      hint: 'Wyróżniony fragment',
      icon: EIcons.quote,
      keywords: 'quote blockquote',
      run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run(),
    },
    {
      title: 'Blok kodu',
      hint: 'Kod lub logi',
      icon: EIcons.codeBlock,
      keywords: 'code pre snippet',
      run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run(),
    },
    {
      title: 'Tabela',
      hint: '3 × 3 z nagłówkiem',
      icon: EIcons.table,
      keywords: 'table grid',
      run: (e, r) =>
        e.chain().focus().deleteRange(r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    {
      title: 'Obraz',
      hint: 'Wyślij plik z dysku',
      icon: EIcons.image,
      keywords: 'image picture zdjecie upload',
      run: (e, r) => {
        e.chain().focus().deleteRange(r).run();
        pickImage(e);
      },
    },
    {
      title: 'Separator',
      hint: 'Pozioma linia',
      icon: EIcons.divider,
      keywords: 'hr divider linia',
      run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run(),
    },
  ];
}

export function filterSlash(items: SlashItem[], query: string) {
  const q = norm(query.trim());
  if (!q) return items;
  return items.filter((i) => norm(`${i.title} ${i.keywords}`).includes(q));
}

interface ListHandle {
  onKeyDown: (p: SuggestionKeyDownProps) => boolean;
}

const SlashList = forwardRef<ListHandle, SuggestionProps<SlashItem>>(function SlashList(props, ref) {
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: nowa lista wyników zaczyna od pierwszej pozycji
  useEffect(() => setActive(0), [props.items]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const pick = (i: number) => {
    const item = props.items[i];
    if (item) props.command(item);
  };
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      const n = props.items.length;
      if (!n) return false;
      if (event.key === 'ArrowDown') {
        setActive((a) => (a + 1) % n);
        return true;
      }
      if (event.key === 'ArrowUp') {
        setActive((a) => (a - 1 + n) % n);
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        pick(active);
        return true;
      }
      return false;
    },
  }));
  if (!props.items.length)
    return (
      <div className="ap-pop w-64 rounded-md border border-line bg-bg p-3 text-[13px] text-sub shadow-lg">
        Brak bloków „{props.query}”
      </div>
    );
  return (
    <div
      ref={list}
      role="listbox"
      aria-label="Wstaw blok"
      className="ap-pop max-h-80 w-64 overflow-auto rounded-md border border-line bg-bg p-1 shadow-lg"
    >
      <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-sub uppercase">
        Wstaw blok
      </div>
      {props.items.map((item, i) => (
        <div
          key={item.title}
          data-i={i}
          role="option"
          tabIndex={-1}
          aria-selected={i === active}
          onMouseEnter={() => setActive(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            pick(i);
          }}
          className={`flex cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 ${i === active ? 'bg-hover' : ''}`}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded border border-line bg-bg text-sub">
            {item.icon}
          </span>
          <span className="min-w-0">
            <span className="block text-[13px] font-medium">{item.title}</span>
            <span className="block truncate text-xs text-sub">{item.hint}</span>
          </span>
        </div>
      ))}
    </div>
  );
});

/** Rozszerzenie: „/” na początku słowa otwiera menu bloków; strzałki, Enter, Esc. */
export function SlashCommand(getItems: () => SlashItem[]) {
  return Extension.create({
    name: 'slashCommand',
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem>({
          editor: this.editor,
          char: '/',
          // W bloku kodu „/” to zwykły znak.
          allow: ({ editor }) => !editor.isActive('codeBlock'),
          items: ({ query }) => filterSlash(getItems(), query),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let r: ReactRenderer<ListHandle, SuggestionProps<SlashItem>> | null = null;
            const place = (p: SuggestionProps<SlashItem>) => {
              const rect = p.clientRect?.();
              const el = r?.element as HTMLElement | undefined;
              if (!rect || !el) return;
              const h = el.offsetHeight || 320;
              const below = rect.bottom + 6 + h < window.innerHeight;
              el.style.top = `${below ? rect.bottom + 6 : Math.max(8, rect.top - h - 6)}px`;
              el.style.left = `${Math.min(rect.left, window.innerWidth - 272)}px`;
            };
            return {
              onStart: (p) => {
                r = new ReactRenderer(SlashList, { props: p, editor: p.editor });
                const el = r.element as HTMLElement;
                el.style.position = 'fixed';
                el.style.zIndex = '60';
                document.body.appendChild(el);
                requestAnimationFrame(() => place(p));
              },
              onUpdate: (p) => {
                r?.updateProps(p);
                place(p);
              },
              onKeyDown: (p) => {
                if (p.event.key === 'Escape') {
                  r?.destroy();
                  r?.element.remove();
                  r = null;
                  return true;
                }
                return r?.ref?.onKeyDown(p) ?? false;
              },
              onExit: () => {
                r?.destroy();
                r?.element.remove();
                r = null;
              },
            };
          },
        }),
      ];
    },
  });
}
