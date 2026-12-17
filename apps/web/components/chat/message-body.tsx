'use client';

import { type ChatMessageDto, type ChatRefDto, type ChatRefType, objectHref } from '@ap/shared';
import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MentionSpan, withMentions } from '../comments';
import { Icons } from '../icons';
import { useOpenTask } from '../task-ui';
import { StatusLozenge } from '../work';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const REF_ICONS: Record<ChatRefType, ReactNode> = {
  task: Icons.list,
  project: Icons.folder,
  note: Icons.note,
  diagram: Icons.diagram,
  artifact: Icons.artifact,
};
export const REF_TYPE_LABELS: Record<ChatRefType, string> = {
  task: 'Zadanie',
  project: 'Projekt',
  note: 'Notatka',
  diagram: 'Diagram',
  artifact: 'Artefakt',
};

/** Odnośniki #KLUCZ jako linki-znaczniki (#ref-KLUCZ), które renderujemy potem jako chipy. */
function withRefs(text: string, refs: ChatRefDto[]): string {
  let out = text;
  for (const r of [...refs].sort((a, b) => b.key.length - a.key.length)) {
    out = out.replace(
      new RegExp(`(^|[^\\p{L}\\p{N}_/#&\\[-])#${esc(r.key)}(?![\\p{L}\\p{N}_-])`, 'gu'),
      (_all, pre: string) => `${pre}[#${r.key}](#ref-${r.key})`,
    );
  }
  return out;
}

/** Wzmianki i odnośniki tylko poza kodem (```blok``` i `fragment` zostają dosłownie). */
function decorate(body: string, m: ChatMessageDto): string {
  return body
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : withRefs(withMentions(part, m.mentions), m.refs)))
    .join('');
}

/** Odnośnik do obiektu jako „smart link”: klucz, tytuł, a dla zadania także status. */
export function RefChip({ r }: { r: ChatRefDto }) {
  const openTask = useOpenTask();
  if (!r.available)
    return (
      <span
        className="inline-flex items-center gap-1 rounded-[3px] border border-dashed border-line px-1 align-baseline text-[13px] text-sub"
        title="Obiekt usunięty albo poza Twoim dostępem"
      >
        <span className="font-mono">{r.key}</span> · niedostępne
      </span>
    );
  const onClick = (e: MouseEvent) => {
    // Zadanie otwieramy w szufladzie nad czatem; Ctrl/⌘ i środkowy przycisk dalej otwierają kartę.
    if (r.type !== 'task' || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    openTask(r.key);
  };
  return (
    <Link
      href={objectHref(r.type, r.key)}
      onClick={onClick}
      title={`${REF_TYPE_LABELS[r.type]} ${r.key}${r.project ? ` · ${r.project.name}` : ''}`}
      className="inline-flex max-w-full items-center gap-1 rounded-[3px] border border-line bg-bg px-1 align-baseline text-[13px] leading-5 text-ink! no-underline! hover:border-blue hover:bg-bluebg [&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:text-sub"
    >
      {REF_ICONS[r.type]}
      <span className="shrink-0 font-mono font-semibold whitespace-nowrap text-blue">{r.key}</span>
      {r.title ? <span className="min-w-0 max-w-[28ch] truncate">{r.title}</span> : null}
      {r.type === 'task' && r.status ? <StatusLozenge status={r.status} /> : null}
    </Link>
  );
}

/** Podgląd pierwszego artefaktu pod wiadomością. */
function ArtifactPreview({ r }: { r: ChatRefDto }) {
  return (
    <div className="mt-2 flex max-w-md items-center gap-3 rounded-md border border-line bg-side p-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-bluebg text-blue">
        {Icons.artifact}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{r.title}</div>
        <div className="truncate text-xs text-sub">
          Artefakt <span className="font-mono">{r.key}</span>
          {r.project ? ` · ${r.project.name}` : ''}
        </div>
      </div>
      <Link
        href={objectHref('artifact', r.key)}
        className="shrink-0 rounded-[3px] px-2 py-1 text-[13px] font-medium text-blue hover:bg-bluebg"
      >
        Otwórz
      </Link>
    </div>
  );
}

/** Treść wiadomości: markdown, wzmianki, chipy odnośników i podgląd artefaktu. */
export function ChatBody({ m, preview = true }: { m: ChatMessageDto; preview?: boolean }) {
  const refs = new Map(m.refs.map((r) => [r.key, r]));
  const artifact = preview ? m.refs.find((r) => r.type === 'artifact' && r.available) : undefined;
  return (
    <>
      <div className="md break-words">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ node: _n, href, children, ...p }) => {
              if (href?.startsWith('#mention-')) return <MentionSpan href={href}>{children}</MentionSpan>;
              const ref = href?.startsWith('#ref-') ? refs.get(href.slice(5)) : undefined;
              if (ref) return <RefChip r={ref} />;
              return (
                <a {...p} href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              );
            },
          }}
        >
          {decorate(m.body, m)}
        </ReactMarkdown>
      </div>
      {artifact ? <ArtifactPreview r={artifact} /> : null}
    </>
  );
}
