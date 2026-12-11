'use client';

import {
  type AttachmentDto,
  type MeDto,
  PRIORITY_LABELS,
  type PrincipalRef,
  TASK_PRIORITIES,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus,
} from '@ap/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { invalidateWork, uploadFile, useDelete, usePrincipals } from '@/lib/queries';
import { Picker, type PickerOption } from './picker';
import { Avatar, Button, cx, Lozenge, Spinner } from './ui';

// ---------- Kontekst zalogowanego ----------

export const MeContext = createContext<MeDto | null>(null);
export function useMe(): MeDto {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe poza Shell');
  return me;
}
export const useCanWrite = () => useMe().role !== 'viewer';
export function useCanDelete(o: { createdBy?: string | null; leadId?: string | null }) {
  const me = useMe();
  return me.role === 'admin' || (me.role !== 'viewer' && (me.id === o.createdBy || me.id === o.leadId));
}

// ---------- Formatowanie ----------

const rel = new Intl.RelativeTimeFormat('pl-PL', { numeric: 'auto' });
export function ago(iso: string): string {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (Math.abs(min) < 1) return 'przed chwilą';
  if (Math.abs(min) < 60) return rel.format(min, 'minute');
  if (Math.abs(min) < 60 * 24) return rel.format(Math.round(min / 60), 'hour');
  if (Math.abs(min) < 60 * 24 * 30) return rel.format(Math.round(min / 1440), 'day');
  return new Date(iso).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' });
}
export const fmtDate = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' });
export function fmtSize(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 ** 2).toFixed(1)} MB`;
}

const today = () => new Date().toLocaleDateString('sv-SE');
/** Termin z wyróżnieniem po terminie (kolor i tekst, nie tylko kolor). */
export function DueDate({ date, done, short }: { date: string; done?: boolean; short?: boolean }) {
  const overdue = !done && date < today();
  const label = short ? date.slice(5).split('-').reverse().join('.') : fmtDate(date);
  return (
    <span
      className={cx('whitespace-nowrap', overdue && 'rounded-[3px] bg-redbg px-1 font-medium text-red')}
      title={overdue ? `Po terminie: ${fmtDate(date)}` : `Termin: ${fmtDate(date)}`}
    >
      {label}
      {overdue ? <span className="sr-only"> (po terminie)</span> : null}
    </span>
  );
}

// ---------- Status, priorytet, osoby ----------

const STATUS_TONE = { todo: 'grey', in_progress: 'blue', in_review: 'amber', done: 'green' } as const;
export function StatusLozenge({ status }: { status: TaskStatus }) {
  return <Lozenge tone={STATUS_TONE[status]}>{TASK_STATUS_LABELS[status]}</Lozenge>;
}
const STATUS_SELECT = {
  todo: 'bg-soft text-sub hover:bg-hover',
  in_progress: 'bg-bluebg text-blue hover:brightness-95',
  in_review: 'bg-amberbg text-amber hover:brightness-95',
  done: 'bg-greenbg text-green hover:brightness-95',
};
const STATUS_OPTIONS: PickerOption<TaskStatus>[] = TASK_STATUSES.map((s) => ({
  value: s,
  label: TASK_STATUS_LABELS[s],
  render: <StatusLozenge status={s} />,
}));
export function StatusSelect({
  value,
  onChange,
  disabled,
}: {
  value: TaskStatus;
  onChange: (s: TaskStatus) => void;
  disabled?: boolean;
}) {
  return (
    <Picker
      aria-label="Status"
      variant="inline"
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={STATUS_OPTIONS}
      className={cx('w-auto px-2.5 text-xs font-bold uppercase', STATUS_SELECT[value])}
    />
  );
}

export function PriorityIcon({ p }: { p: TaskPriority }) {
  const path = { high: 'M3 10l5-5 5 5', medium: 'M3 6h10M3 10h10', low: 'M3 6l5 5 5-5' }[p];
  const color = { high: '#c9372c', medium: '#b65c02', low: '#0c66e4' }[p];
  return (
    <svg
      viewBox="0 0 16 16"
      width={14}
      height={14}
      aria-label={`Priorytet: ${PRIORITY_LABELS[p]}`}
      role="img"
      className="shrink-0"
    >
      <path d={path} fill="none" stroke={color} strokeWidth={2} />
    </svg>
  );
}

export function PrioritySelect({
  value,
  onChange,
  disabled,
}: {
  value: TaskPriority;
  onChange: (p: TaskPriority) => void;
  disabled?: boolean;
}) {
  return (
    <Picker
      aria-label="Priorytet"
      variant="inline"
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={TASK_PRIORITIES.map((p) => ({
        value: p,
        label: PRIORITY_LABELS[p],
        icon: <PriorityIcon p={p} />,
      }))}
    />
  );
}

/** Opcje projektów: klucz w znaczku, potem nazwa; szukanie po obu. */
export function projectOptions(projects: { key: string; name: string }[] | undefined): PickerOption[] {
  return (projects ?? []).map((p) => ({
    value: p.key,
    label: p.name,
    keywords: p.key,
    icon: (
      <span className="shrink-0 rounded-[3px] bg-soft px-1 font-mono text-[11px] leading-[18px] font-semibold text-sub">
        {p.key}
      </span>
    ),
  }));
}

/** Opcje osób i agentów z awatarami, do każdego wyboru osoby w aplikacji. */
export function principalOptions(
  people: PrincipalRef[] | undefined,
  { kind }: { kind?: 'user' | 'agent' } = {},
): PickerOption[] {
  return (people ?? [])
    .filter((p) => !kind || p.kind === kind)
    .map((p) => ({
      value: p.id,
      label: p.name,
      icon: <PersonAvatar p={p} size={20} />,
      hint: p.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : undefined,
    }));
}
/** Pusta opcja („Nieprzypisane”, „Brak”) z przerywanym kółkiem zamiast awatara. */
export const emptyPersonOption = (label: string): PickerOption => ({
  value: '',
  label,
  icon: <PersonAvatar p={null} size={20} />,
});

export function PrincipalSelect({
  value,
  onChange,
  disabled,
  label = 'Osoba przypisana',
  emptyLabel = 'Nieprzypisane',
  variant = 'inline',
  id,
  className,
  'aria-describedby': describedBy,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  label?: string;
  emptyLabel?: string;
  variant?: 'field' | 'inline' | 'filter';
  id?: string;
  className?: string;
  'aria-describedby'?: string;
}) {
  const people = usePrincipals();
  return (
    <Picker
      id={id}
      aria-label={id ? undefined : label}
      aria-describedby={describedBy}
      variant={variant}
      className={className}
      value={value ?? ''}
      disabled={disabled}
      onChange={(v) => onChange(v || null)}
      searchPlaceholder="Szukaj osoby lub agenta…"
      searchable
      options={[emptyPersonOption(emptyLabel), ...principalOptions(people.data)]}
    />
  );
}

export function PersonAvatar({ p, size = 24 }: { p: PrincipalRef | null; size?: number }) {
  if (!p)
    return (
      <span
        title="Nieprzypisane"
        className="inline-grid shrink-0 place-items-center rounded-full border border-dashed border-sub text-sub"
        style={{ width: size, height: size, fontSize: size * 0.45 }}
      >
        ?
      </span>
    );
  return <Avatar name={p.name} color={p.kind === 'agent' ? 'var(--agent)' : p.avatarColor} size={size} />;
}
export function Person({ p, size = 24 }: { p: PrincipalRef | null; size?: number }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <PersonAvatar p={p} size={size} />
      <span className="truncate">{p ? p.name : 'Nieprzypisane'}</span>
      {p?.kind === 'agent' ? <Lozenge tone="agent">Agent</Lozenge> : null}
    </span>
  );
}

// ---------- Markdown ----------

export function Markdown({ children, empty = 'Brak opisu.' }: { children: string; empty?: string }) {
  if (!children.trim()) return <p className="text-sub italic">{empty}</p>;
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ a: ({ node: _n, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" /> }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** Edytor markdown: podgląd po kliknięciu, tekst przy edycji. Zapis przyciskiem lub Ctrl/⌘+Enter. */
export function MdField({
  value,
  onSave,
  disabled,
  placeholder = 'Dodaj opis…',
  minRows = 6,
  startEditing = false,
}: {
  value: string;
  onSave: (v: string) => Promise<unknown>;
  disabled?: boolean;
  placeholder?: string;
  minRows?: number;
  /** Otwórz od razu w trybie edycji (np. nowa notatka). */
  startEditing?: boolean;
}) {
  const [editing, setEditing] = useState(startEditing && !disabled);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) area.current?.focus();
  }, [editing]);
  const save = async () => {
    setBusy(true);
    try {
      await onSave(draft);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };
  const start = () => {
    setDraft(value);
    setEditing(true);
  };
  if (disabled) return <Markdown>{value}</Markdown>;
  if (!editing)
    return (
      <div className="group relative">
        {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: kliknięcie w treść to skrót myszy; z klawiatury służy przycisk Edytuj */}
        <div onClick={start} className="-mx-2 cursor-text rounded-[3px] px-2 py-1 hover:bg-soft">
          <Markdown empty={placeholder}>{value}</Markdown>
        </div>
        <Button
          variant="subtle"
          className="absolute -top-8 right-0 h-7 opacity-0 group-hover:opacity-100 focus:opacity-100"
          onClick={start}
        >
          Edytuj
        </Button>
      </div>
    );
  return (
    <div>
      <textarea
        aria-label="Treść (markdown)"
        ref={area}
        rows={Math.max(minRows, draft.split('\n').length + 1)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
          if (e.key === 'Escape') setEditing(false);
        }}
        className="w-full rounded-[3px] border-2 border-blue bg-bg p-2 font-mono text-sm outline-none"
        placeholder="Markdown: **pogrubienie**, - lista, [link](https://…)"
      />
      <div className="mt-2 flex items-center gap-2">
        <Button variant="primary" onClick={save} busy={busy}>
          Zapisz
        </Button>
        <Button variant="subtle" onClick={() => setEditing(false)}>
          Anuluj
        </Button>
        <span className="text-xs text-sub">Ctrl/⌘+Enter zapisuje, Esc anuluje</span>
      </div>
    </div>
  );
}

// ---------- Załączniki ----------

export function Attachments({
  ownerType,
  ownerKey,
  items,
  leadId,
}: {
  ownerType: 'project' | 'task' | 'note';
  ownerKey: string;
  items: AttachmentDto[];
  leadId?: string | null;
}) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const me = useMe();
  const del = useDelete();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const send = async (files: FileList | File[]) => {
    setError(null);
    const list = [...files];
    setBusy(list.length);
    for (const f of list) {
      try {
        await uploadFile(ownerType, ownerKey, f);
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      }
      setBusy((n) => n - 1);
    }
    invalidateWork(qc);
  };
  const canDel = (a: AttachmentDto) =>
    me.role === 'admin' || (canWrite && (a.uploadedBy?.id === me.id || leadId === me.id));
  return (
    <div>
      {items.length ? (
        <ul className="mb-2 grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2">
          {items.map((a) => (
            <li key={a.id} className="group relative overflow-hidden rounded border border-line">
              <a href={a.url} target="_blank" rel="noopener noreferrer" className="block" title={a.fileName}>
                {a.isImage ? (
                  // biome-ignore lint/performance/noImgElement: obraz z API za sesją, bez optymalizacji Next
                  <img
                    src={a.url}
                    alt={a.fileName}
                    className="h-20 w-full bg-soft object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span className="grid h-20 place-items-center bg-soft text-xs font-bold text-sub uppercase">
                    {a.fileName.split('.').pop()?.slice(0, 5) || 'plik'}
                  </span>
                )}
                <span className="block truncate px-2 pt-1 text-xs">{a.fileName}</span>
                <span className="block px-2 pb-1 text-[11px] text-sub">{fmtSize(a.size)}</span>
              </a>
              {canDel(a) ? (
                <button
                  type="button"
                  aria-label={`Usuń ${a.fileName}`}
                  onClick={() => del.mutate(`/attachments/${a.id}`)}
                  className="absolute top-1 right-1 hidden size-6 cursor-pointer place-items-center rounded bg-bg/90 text-sub shadow group-hover:grid focus:grid"
                >
                  ✕
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canWrite ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: strefa upuszczania; z klawiatury służy przycisk „wybierz z dysku”
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (e.dataTransfer.files.length) send(e.dataTransfer.files);
          }}
          className={cx(
            'flex items-center gap-2 rounded border border-dashed px-3 py-2 text-sm text-sub',
            over ? 'border-blue bg-bluebg' : 'border-line',
          )}
        >
          {busy ? <Spinner /> : null}
          <span>{busy ? `Wysyłanie (${busy})…` : 'Przeciągnij pliki lub zdjęcia tutaj albo'}</span>
          <Button
            variant="subtle"
            className="h-7 text-blue"
            onClick={() => input.current?.click()}
            disabled={!!busy}
          >
            wybierz z dysku
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) send(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      ) : !items.length ? (
        <p className="text-sm text-sub">Brak plików.</p>
      ) : null}
      {error ? <p className="mt-1 text-xs text-red">{error}</p> : null}
    </div>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <h3 className="mt-5 mb-1.5 text-xs font-semibold text-sub">{children}</h3>;
}
