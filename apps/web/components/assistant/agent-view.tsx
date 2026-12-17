'use client';

import {
  ASSISTANT_CONTEXT_TYPES,
  ASSISTANT_MESSAGE_MAX,
  ASSISTANT_PROVIDER_INFO,
  type AssistantContext,
  type AssistantContextType,
  type AssistantConversationDto,
  type AssistantStatusDto,
  isRunActive,
} from '@ap/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import {
  useAssistantStatus,
  useCancelRun,
  useConfirm,
  useConversation,
  useConversations,
  useDeleteConversation,
  useRenameConversation,
  useRunStream,
  useSendMessage,
  useStartConversation,
} from '@/lib/assistant';
import { Icons } from '../icons';
import { Avatar, Button, ConfirmDialog, cx, FilterInput, Spinner } from '../ui';
import { ago, useMe } from '../work';
import { AgentMarkdown, AssistantBlocks, Steps } from './blocks';

const CONTEXT_LABEL: Record<AssistantContextType, string> = {
  project: 'Projekt',
  task: 'Zadanie',
  note: 'Notatka',
  diagram: 'Diagram',
  artifact: 'Artefakt',
};

const SUGGESTIONS = [
  'Co czeka na mnie dziś?',
  'Podsumuj zmiany od wczoraj',
  'Zaplanuj zadania z notatki',
  'Napisz ogłoszenie na Tablicę',
];
const SUGGESTIONS_RO = ['Co czeka na mnie dziś?', 'Podsumuj zmiany od wczoraj', 'Znajdź zadania bez osoby'];

function groupLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (d.getTime() >= start) return 'Dzisiaj';
  if (d.getTime() >= start - 86_400_000) return 'Wczoraj';
  if (d.getTime() >= start - 6 * 86_400_000) return 'W tym tygodniu';
  return 'Wcześniej';
}

function ConversationList({ activeId, className }: { activeId: string | null; className?: string }) {
  const [q, setQ] = useState('');
  const list = useConversations(q.trim());
  const rows = list.data ?? [];
  const groups: [string, AssistantConversationDto[]][] = [];
  for (const c of rows) {
    const g = groupLabel(c.updatedAt);
    const last = groups[groups.length - 1];
    if (last?.[0] === g) last[1].push(c);
    else groups.push([g, [c]]);
  }
  return (
    <aside
      className={cx('flex flex-col border-r border-line bg-side', className)}
      aria-label="Rozmowy z agentem"
    >
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <h1 className="flex-1 text-base font-semibold">Agent</h1>
        <Link
          href="/agent/new"
          className="inline-flex h-8 items-center gap-1 rounded-[3px] bg-agent px-2.5 font-medium text-on-accent hover:brightness-110 max-md:min-h-10"
        >
          <span aria-hidden>+</span> Nowa rozmowa
        </Link>
      </div>
      <div className="px-3 pb-2">
        <FilterInput
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Szukaj w rozmowach"
          aria-label="Szukaj w rozmowach"
        />
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {list.isPending ? (
          <div className="grid place-items-center py-8">
            <Spinner />
          </div>
        ) : !rows.length ? (
          <p className="px-2 py-6 text-center text-[13px] text-sub">
            {q ? 'Brak rozmów pasujących do wyszukiwania.' : 'Nie masz jeszcze rozmów. Zacznij nową.'}
          </p>
        ) : (
          groups.map(([g, items]) => (
            <div key={g}>
              <h2 className="px-2 pt-3 pb-1 text-[11px] font-semibold text-sub">{g}</h2>
              {items.map((c) => (
                <Link
                  key={c.id}
                  href={`/agent/${c.id}`}
                  aria-current={c.id === activeId ? 'page' : undefined}
                  className={cx(
                    'block rounded-[4px] px-2 py-2 max-md:py-3',
                    c.id === activeId ? 'bg-agentbg' : 'hover:bg-hover',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate font-medium">{c.title}</span>
                    {c.lastRunStatus === 'awaiting_confirmation' ? (
                      <span
                        className="size-2 shrink-0 rounded-full bg-amber"
                        title="Czeka na potwierdzenie"
                      />
                    ) : c.lastRunStatus && isRunActive(c.lastRunStatus) ? (
                      <Spinner />
                    ) : null}
                  </span>
                  <span className="block truncate text-xs text-sub">
                    {c.context ? `${CONTEXT_LABEL[c.context.type]} ${c.context.key} · ` : ''}
                    {ago(c.updatedAt)}
                  </span>
                </Link>
              ))}
            </div>
          ))
        )}
      </nav>
      <p className="border-t border-line px-3 py-2 text-[11px] text-sub">
        Rozmowy są prywatne. Administrator widzi tylko liczby: tokeny, koszt i użyte narzędzia.
      </p>
    </aside>
  );
}

/** Pole wiadomości: rośnie do 5 linii, Enter wysyła, w trakcie pracy przycisk „Zatrzymaj”. */
function Composer({
  status,
  onSend,
  busy,
  running,
  onStop,
  context,
  onClearContext,
  autoFocus,
}: {
  status: AssistantStatusDto;
  onSend: (text: string) => Promise<unknown>;
  busy: boolean;
  running: boolean;
  onStop?: () => void;
  context?: AssistantContext | null;
  onClearContext?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: wysokość liczona po każdej zmianie tekstu
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.style.height = `${Math.min(el.scrollHeight, line * 5 + 16)}px`;
  }, [text]);
  const ok = text.trim().length > 0 && text.length <= ASSISTANT_MESSAGE_MAX && !busy && !running;
  const send = async () => {
    if (!ok) return;
    const v = text.trim();
    setText('');
    try {
      await onSend(v);
    } catch {
      setText(v);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  const left = status.limit.daily ? `dziś ${status.limit.usedToday} z ${status.limit.daily} zapytań` : null;
  return (
    <div className="border-t border-line bg-bg px-4 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] md:px-6 md:pb-3">
      {context ? (
        <div className="mb-1.5 flex">
          <span className="inline-flex items-center gap-1 rounded-full bg-agentbg px-2.5 text-[12px] leading-6 font-medium text-agent">
            Kontekst: {CONTEXT_LABEL[context.type]} {context.key}
            {onClearContext ? (
              <button
                type="button"
                onClick={onClearContext}
                aria-label="Usuń kontekst"
                className="-mr-1 grid size-5 cursor-pointer place-items-center rounded-full hover:bg-hover"
              >
                ×
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
      <div className="flex items-end gap-2 rounded-md border border-line bg-bg px-2 py-1.5 focus-within:border-blue focus-within:ring-1 focus-within:ring-blue">
        <label htmlFor="agent-input" className="sr-only">
          Wiadomość do agenta
        </label>
        <textarea
          id="agent-input"
          ref={ref}
          rows={1}
          value={text}
          // biome-ignore lint/a11y/noAutofocus: nowa rozmowa to ekran z jednym polem, fokus na nim jest oczekiwany
          autoFocus={autoFocus}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={status.readOnly ? 'Zapytaj o projekty, zadania, notatki…' : 'Wiadomość do agenta'}
          className="max-h-[140px] min-h-[24px] flex-1 resize-none bg-transparent px-1 py-1 leading-5 outline-none max-md:text-base"
          maxLength={ASSISTANT_MESSAGE_MAX}
        />
        {running ? (
          <Button onClick={onStop} className="shrink-0" aria-label="Zatrzymaj agenta">
            <span className="size-2.5 rounded-[2px] bg-current" aria-hidden />
            Zatrzymaj
          </Button>
        ) : (
          <Button
            variant="primary"
            className="shrink-0 bg-agent"
            disabled={!ok}
            busy={busy}
            onClick={() => void send()}
          >
            Wyślij
          </Button>
        )}
      </div>
      <p className="mt-1 text-[11px] text-sub max-md:hidden">
        Enter wysyła · Shift+Enter nowa linia{left ? ` · ${left}` : ''}
        {status.readOnly ? ' · tylko odczyt (rola Viewer)' : ''}
      </p>
    </div>
  );
}

function AgentAvatar({ name }: { name: string }) {
  return (
    <span
      title={name}
      className="grid size-7 shrink-0 place-items-center rounded-full bg-agent text-on-accent"
      aria-hidden
    >
      {Icons.agent}
    </span>
  );
}

function UserBubble({ text }: { text: string }) {
  const me = useMe();
  return (
    <div className="flex justify-end gap-2">
      <div className="max-w-[85%] rounded-lg rounded-tr-sm bg-bluebg px-3 py-2 whitespace-pre-wrap md:max-w-[70%]">
        {text}
      </div>
      <span className="max-md:hidden">
        <Avatar name={me.name} color={me.avatarColor} />
      </span>
    </div>
  );
}

function errorText(e: unknown) {
  return e instanceof ApiError ? e.message : 'Nie udało się wysłać. Spróbuj ponownie.';
}

/** Rozmowa: wiadomości, kroki na żywo, potwierdzenia i pole wiadomości przyklejone do dołu. */
function ConversationPane({ id, status }: { id: string; status: AssistantStatusDto }) {
  const router = useRouter();
  const conv = useConversation(id);
  const send = useSendMessage(id);
  const run = conv.data?.activeRun ?? null;
  const live = useRunStream(id, run);
  const confirm = useConfirm(id, run?.id ?? '');
  const cancel = useCancelRun(id);
  const rename = useRenameConversation(id);
  const del = useDeleteConversation();
  const [deciding, setDeciding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [menu, setMenu] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const running = !!run && isRunActive(run.status);

  // Przewijanie do dołu przy nowej treści, chyba że ktoś czyta wyżej.
  const stick = useRef(true);
  const msgCount = conv.data?.messages.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: przewijamy po każdej zmianie treści
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgCount, live?.text, live?.steps.length]);

  if (conv.isPending)
    return (
      <div className="grid flex-1 place-items-center">
        <Spinner />
      </div>
    );
  if (conv.error || !conv.data)
    return (
      <div className="grid flex-1 place-items-center p-6 text-center text-sub">
        <div>
          <p>Nie znaleziono rozmowy.</p>
          <Link href="/agent" className="mt-2 inline-block">
            Wróć do listy
          </Link>
        </div>
      </div>
    );
  const c = conv.data;
  const decide = async (callId: string, approve: boolean) => {
    setDeciding(callId);
    setError(null);
    try {
      await confirm.mutateAsync({ callId, approve });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setDeciding(null);
    }
  };
  const doRename = () => {
    setMenu(false);
    const title = window.prompt('Nazwa rozmowy', c.title)?.trim();
    if (title && title !== c.title) rename.mutate(title);
  };
  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={c.title}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-2 md:px-6">
        <Link
          href="/agent"
          aria-label="Wróć do rozmów"
          className="grid size-10 place-items-center rounded-[3px] text-sub hover:bg-hover md:hidden"
        >
          <svg viewBox="0 0 16 16" width={18} height={18} aria-hidden>
            <path
              d="M10 3 5 8l5 5"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
            />
          </svg>
        </Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{c.title}</h2>
          <p className="truncate text-[11px] text-sub max-md:hidden">
            {ASSISTANT_PROVIDER_INFO[status.provider]?.label} · {status.model}
          </p>
        </div>
        <div className="relative">
          <Button
            variant="subtle"
            aria-label="Opcje rozmowy"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}
            className="max-md:size-10 max-md:px-0"
          >
            •••
          </Button>
          {menu ? (
            <div
              role="menu"
              className="absolute top-full right-0 z-20 mt-1 w-48 rounded-md border border-line bg-bg py-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                onClick={doRename}
                className="block w-full cursor-pointer px-3 py-2 text-left hover:bg-hover"
              >
                Zmień nazwę
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  setAskDelete(true);
                }}
                className="block w-full cursor-pointer px-3 py-2 text-left text-red hover:bg-hover"
              >
                Usuń rozmowę
              </button>
            </div>
          ) : null}
        </div>
      </header>
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {c.messages.map((m) =>
            m.role === 'user' ? (
              <UserBubble
                key={m.id}
                text={m.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n')}
              />
            ) : (
              <div key={m.id} className="flex gap-2.5">
                <AgentAvatar name={status.name} />
                <div className="min-w-0 flex-1">
                  <div className="mb-0.5 flex items-center gap-1.5 text-[13px]">
                    <span className="font-semibold">{status.name}</span>
                    <span className="text-xs text-sub">{ago(m.createdAt)}</span>
                  </div>
                  <AssistantBlocks
                    blocks={m.content}
                    deciding={deciding}
                    onDecide={
                      run?.status === 'awaiting_confirmation' && run.id === m.runId ? decide : undefined
                    }
                  />
                </div>
              </div>
            ),
          )}
          {running ? (
            <div className="flex gap-2.5" aria-live="polite">
              <AgentAvatar name={status.name} />
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 text-[13px] font-semibold">{status.name}</div>
                {live?.steps.length ? <Steps steps={live.steps} live /> : null}
                {live?.text ? (
                  <AgentMarkdown>{live.text}</AgentMarkdown>
                ) : (
                  <p className="flex items-center gap-2 text-[13px] text-sub">
                    <Spinner /> {run?.status === 'queued' ? 'W kolejce…' : 'Myślę…'}
                  </p>
                )}
              </div>
            </div>
          ) : null}
          {error ? (
            <p className="rounded-md bg-redbg px-3 py-2 text-[13px] text-red" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
      {run?.status === 'awaiting_confirmation' ? (
        <p className="border-t border-line bg-amberbg px-4 py-2 text-center text-[13px] md:px-6">
          Agent czeka na Twoją decyzję w karcie powyżej.
        </p>
      ) : null}
      <Composer
        status={status}
        busy={send.isPending}
        running={running}
        onStop={() => run && cancel.mutate(run.id)}
        context={c.context}
        onSend={async (text) => {
          setError(null);
          stick.current = true;
          try {
            await send.mutateAsync(text);
          } catch (e) {
            setError(errorText(e));
            throw e;
          }
        }}
      />
      <ConfirmDialog
        open={askDelete}
        onOpenChange={setAskDelete}
        title="Usunąć rozmowę?"
        confirmLabel="Usuń"
        tone="red"
        irreversible
        busy={del.isPending}
        onConfirm={async () => {
          await del.mutateAsync(id);
          router.replace('/agent');
        }}
      >
        Rozmowa i jej wiadomości znikną bezpowrotnie. Zmiany, które agent zrobił w projektach, zostają.
      </ConfirmDialog>
    </section>
  );
}

/** Nowa rozmowa: powitanie, podpowiedzi i pole wiadomości (z kontekstem z ?type=&key=). */
function NewConversation({ status }: { status: AssistantStatusDto }) {
  const router = useRouter();
  const params = useSearchParams();
  const start = useStartConversation();
  const type = params.get('type');
  const key = params.get('key');
  const [context, setContext] = useState<AssistantContext | null>(
    type && key && (ASSISTANT_CONTEXT_TYPES as readonly string[]).includes(type)
      ? { type: type as AssistantContextType, key }
      : null,
  );
  const [error, setError] = useState<string | null>(null);
  const me = useMe();
  const go = async (message: string) => {
    setError(null);
    try {
      const r = await start.mutateAsync({ message, context: context ?? undefined });
      router.replace(`/agent/${r.conversation.id}`);
    } catch (e) {
      setError(errorText(e));
      throw e;
    }
  };
  const suggestions = status.readOnly ? SUGGESTIONS_RO : SUGGESTIONS;
  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label="Nowa rozmowa">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-2 md:hidden">
        <Link
          href="/agent"
          aria-label="Wróć do rozmów"
          className="grid size-10 place-items-center rounded-[3px] text-sub hover:bg-hover"
        >
          <svg viewBox="0 0 16 16" width={18} height={18} aria-hidden>
            <path
              d="M10 3 5 8l5 5"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinecap="round"
            />
          </svg>
        </Link>
        <h2 className="font-semibold">Nowa rozmowa</h2>
      </header>
      <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-4 py-6">
        <div className="w-full max-w-xl text-center">
          <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-agentbg text-agent [&_svg]:size-6">
            {Icons.agent}
          </span>
          <h1 className="text-xl font-semibold">Cześć, {me.name.split(' ')[0]}. W czym pomóc?</h1>
          <p className="mx-auto mt-1 max-w-md text-[13px] text-sub">
            {status.name} działa w Twoim imieniu i z Twoimi uprawnieniami: szuka, podsumowuje, zakłada i
            zmienia zadania, notatki, diagramy i wiadomości.
            {status.readOnly ? ' Masz rolę Viewer, więc agent tylko czyta.' : ''}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={start.isPending}
                onClick={() => void go(s).catch(() => {})}
                className="h-8 cursor-pointer rounded-full border border-line bg-bg px-3 text-[13px] text-sub hover:bg-hover hover:text-ink max-md:min-h-10"
              >
                {s}
              </button>
            ))}
          </div>
          {error ? (
            <p className="mt-4 rounded-md bg-redbg px-3 py-2 text-[13px] text-red" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
      <Composer
        status={status}
        busy={start.isPending}
        running={false}
        context={context}
        onClearContext={() => setContext(null)}
        onSend={go}
        autoFocus
      />
    </section>
  );
}

/**
 * Zakładka Agent (ADR-029): lista rozmów i rozmowa obok siebie; na telefonie lista i rozmowa to osobne
 * ekrany (/agent, /agent/[id]), a pole wiadomości jest przyklejone do dołu nad klawiaturą.
 */
export function AgentView({ id }: { id: string | null }) {
  const status = useAssistantStatus();
  const s = status.data;
  const me = useMe();
  if (status.isPending)
    return (
      <div className="grid place-items-center py-16">
        <Spinner />
      </div>
    );
  if (!s?.available)
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-agentbg text-agent [&_svg]:size-6">
          {Icons.agent}
        </span>
        <h1 className="text-xl font-semibold">Agent AI jest niedostępny</h1>
        <p className="mt-1 text-sub">{s?.reason ?? status.error?.message ?? 'Spróbuj ponownie później.'}</p>
        {me.role === 'admin' ? (
          <Link href="/admin/assistant" className="mt-4 inline-block font-medium">
            Skonfiguruj Agenta AI
          </Link>
        ) : null}
      </div>
    );
  const isNew = id === 'new';
  const convId = id && !isNew ? id : null;
  return (
    <div className="relative -mx-4 -mt-5 -mb-10 flex h-[calc(100%+3.75rem)] min-h-[420px] overflow-hidden md:-mx-6">
      <ConversationList
        activeId={convId}
        className={cx('w-[272px] shrink-0', id ? 'max-md:hidden' : 'max-md:w-full')}
      />
      <div className={cx('min-w-0 flex-1 flex-col', id ? 'flex' : 'hidden md:flex')}>
        {convId ? <ConversationPane key={convId} id={convId} status={s} /> : <NewConversation status={s} />}
      </div>
    </div>
  );
}
