'use client';

import { type AssistantBlock, type AssistantObjectRef, objectHref } from '@ap/shared';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import type { LiveStep } from '@/lib/assistant';
import { Icons } from '../icons';
import { Button, cx, Lozenge, Spinner } from '../ui';
import { Markdown } from '../work';

/** #WEB-12, #N-8, #D-4, #A-5, #WEB w odpowiedzi agenta jako odnośniki do obiektów. */
const KEY_RE = /(^|[\s(>[])#((?:[A-Z][A-Z0-9]{0,9}-\d+)|(?:[A-Z][A-Z0-9]{1,9}))(?![\w-])/g;
export function keyType(key: string): string {
  if (/^N-\d+$/.test(key)) return 'note';
  if (/^D-\d+$/.test(key)) return 'diagram';
  if (/^A-\d+$/.test(key)) return 'artifact';
  if (/-\d+$/.test(key)) return 'task';
  return 'project';
}
export function linkifyKeys(md: string): string {
  // Bloki kodu zostają bez zmian.
  return md
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(
            KEY_RE,
            (_m, pre: string, key: string) => `${pre}[${key}](${objectHref(keyType(key), key)})`,
          ),
    )
    .join('');
}

export function AgentMarkdown({ children }: { children: string }) {
  return <Markdown empty="">{linkifyKeys(children)}</Markdown>;
}

const STATUS_ICON: Record<string, ReactNode> = {
  ok: <span className="text-green">{Icons.check}</span>,
  error: <span className="text-red">{Icons.warn}</span>,
  rejected: <span className="text-sub">{Icons.close}</span>,
  needs_confirmation: <span className="text-amber">{Icons.warn}</span>,
};

export function ObjectChip({ o }: { o: AssistantObjectRef }) {
  return (
    <Link
      href={objectHref(o.type, o.key)}
      className="inline-flex max-w-full items-center gap-1 rounded-[3px] border border-line px-1 text-[13px] leading-5 font-medium text-blue hover:bg-hover"
    >
      <span className="shrink-0">{o.key}</span>
      <span className="truncate text-ink">{o.title !== o.key ? o.title : ''}</span>
    </Link>
  );
}

type Step = Pick<LiveStep, 'callId' | 'tool' | 'label' | 'write' | 'status' | 'summary' | 'object'>;

function StepRow({ s }: { s: Step }) {
  return (
    <li className="flex min-h-7 items-start gap-2 py-0.5 text-[13px] text-sub">
      <span className="mt-[3px] grid size-4 shrink-0 place-items-center">
        {s.status === 'running' ? <Spinner /> : STATUS_ICON[s.status]}
      </span>
      <span className="min-w-0 flex-1">
        <span className="font-medium text-ink">{s.label}</span>
        {s.object ? (
          <>
            {' '}
            <ObjectChip o={s.object} />
          </>
        ) : s.summary ? (
          <span> · {s.summary}</span>
        ) : null}
        {s.write && s.status === 'ok' ? (
          <span className="ml-1.5 align-middle">
            <Lozenge tone="agent">zapis</Lozenge>
          </span>
        ) : null}
      </span>
    </li>
  );
}

/** Kroki narzędzi: zwinięte do jednej linii, gdy agent skończył (na telefonie zawsze na start). */
export function Steps({ steps, live }: { steps: Step[]; live?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  const writes = steps.filter((s) => s.write && s.status === 'ok').length;
  const errors = steps.filter((s) => s.status === 'error').length;
  const show = live || open;
  return (
    <div className="my-1.5 rounded-md border border-line bg-side px-3 py-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={show}
        disabled={live}
        className="flex min-h-8 w-full cursor-pointer items-center gap-2 text-left text-[13px] font-medium text-sub disabled:cursor-default max-md:min-h-11"
      >
        <span className="text-agent">{Icons.agent}</span>
        <span className="flex-1">
          {live ? 'Pracuję' : 'Kroki'} · {steps.length}
          {writes ? ` · zmiany: ${writes}` : ''}
          {errors ? ` · błędy: ${errors}` : ''}
        </span>
        {live ? null : (
          <svg
            viewBox="0 0 16 16"
            width={14}
            height={14}
            aria-hidden
            className={cx('transition', show && 'rotate-180')}
          >
            <path
              d="m4 6 4 4 4-4"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
            />
          </svg>
        )}
      </button>
      {show ? (
        <ul className="pb-1" aria-live={live ? 'polite' : undefined}>
          {steps.map((s) => (
            <StepRow key={s.callId} s={s} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ConfirmCard({
  block,
  onDecide,
  busy,
}: {
  block: Extract<AssistantBlock, { type: 'confirm' }>;
  onDecide?: (approve: boolean) => void;
  busy?: boolean;
}) {
  const pending = block.status === 'pending';
  return (
    <div
      className={cx(
        'my-2 rounded-md border px-3 py-2.5',
        pending ? 'border-amber bg-amberbg' : 'border-line bg-side',
      )}
      role={pending ? 'alert' : undefined}
    >
      <div className="flex items-start gap-2">
        <span className={cx('mt-0.5', pending ? 'text-amber' : 'text-sub')}>{Icons.warn}</span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{block.title}</div>
          {block.detail ? (
            <p className="mt-0.5 text-[13px] whitespace-pre-line text-sub">{block.detail}</p>
          ) : null}
          {pending && onDecide ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                variant={block.tool.startsWith('delete') ? 'danger' : 'primary'}
                busy={busy}
                onClick={() => onDecide(true)}
              >
                {block.tool.startsWith('delete') ? 'Przenieś do kosza' : 'Zatwierdź'}
              </Button>
              <Button disabled={busy} onClick={() => onDecide(false)}>
                Anuluj
              </Button>
            </div>
          ) : (
            <p className="mt-1 text-[13px] font-medium text-sub">
              {block.status === 'approved'
                ? 'Zatwierdzone'
                : block.status === 'rejected'
                  ? 'Anulowane'
                  : 'Czeka na decyzję'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Treść wiadomości agenta: kroki zebrane w jedną grupę przed tekstem, karty potwierdzeń, błędy. */
export function AssistantBlocks({
  blocks,
  onDecide,
  deciding,
}: {
  blocks: AssistantBlock[];
  onDecide?: (callId: string, approve: boolean) => void;
  deciding?: string | null;
}) {
  // Kolejne kroki narzędzi grupujemy; tekst i karty zostają w kolejności.
  // Bloki wiadomości są niezmienne, więc pozycja w treści jest stabilnym kluczem.
  const groups: (
    | { kind: 'steps'; key: string; steps: Step[] }
    | { kind: 'block'; key: string; b: AssistantBlock }
  )[] = [];
  for (const b of blocks) {
    if (b.type === 'tool') {
      const last = groups[groups.length - 1];
      const step: Step = { ...b, status: b.status };
      if (last?.kind === 'steps') last.steps.push(step);
      else groups.push({ kind: 'steps', key: `s${groups.length}`, steps: [step] });
    } else groups.push({ kind: 'block', key: `b${groups.length}`, b });
  }
  return (
    <>
      {groups.map((g) => {
        if (g.kind === 'steps') return <Steps key={g.key} steps={g.steps} />;
        const b = g.b;
        if (b.type === 'text') return <AgentMarkdown key={g.key}>{b.text}</AgentMarkdown>;
        if (b.type === 'error')
          return (
            <p key={g.key} className="my-1 rounded-md bg-redbg px-3 py-2 text-[13px] text-red" role="alert">
              {b.message}
            </p>
          );
        if (b.type === 'confirm')
          return (
            <ConfirmCard
              key={b.callId}
              block={b}
              busy={deciding === b.callId}
              onDecide={onDecide ? (approve) => onDecide(b.callId, approve) : undefined}
            />
          );
        return null;
      })}
    </>
  );
}
