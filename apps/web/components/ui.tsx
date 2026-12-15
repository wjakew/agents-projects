'use client';

import { initials } from '@ap/shared';
import * as D from '@radix-ui/react-dialog';
import {
  type ButtonHTMLAttributes,
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  useId,
  useState,
} from 'react';
import { Icons } from './icons';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'default' | 'subtle' | 'danger';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-blue text-on-accent hover:brightness-110',
  default: 'bg-soft hover:bg-hover',
  subtle: 'bg-transparent hover:bg-hover',
  danger: 'bg-red text-on-accent hover:brightness-110',
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }
>(function Button({ variant = 'default', busy, className, children, disabled, ...p }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      {...p}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[3px] px-3 font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-10',
        VARIANTS[variant],
        className,
      )}
    >
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
});

export function Spinner() {
  return (
    <span
      className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
      aria-hidden
    />
  );
}

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: (id: string, describedBy?: string) => ReactNode;
}) {
  const id = useId();
  const msg = error ?? hint;
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-sub">
        {label}
      </label>
      {children(id, msg ? `${id}-msg` : undefined)}
      {msg ? (
        <p id={`${id}-msg`} className={cx('mt-1 text-xs', error ? 'text-red' : 'text-sub')}>
          {msg}
        </p>
      ) : null}
    </div>
  );
}

const control =
  'h-10 w-full rounded-[3px] border-2 border-line bg-bg px-2 text-base outline-none focus:border-blue aria-[invalid=true]:border-red';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...p },
  ref,
) {
  return <input ref={ref} {...p} className={cx(control, className)} />;
});

/** Pole wyszukiwania/filtra: niższe i węższe niż pola formularzy. */
/** Pole wyszukiwania na paskach filtrów: ikona lupy, wysokość jak chipy filtrów. className ustawia szerokość. */
export function FilterInput({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={cx('relative inline-flex items-center text-sub', className ?? 'w-56')}>
      <span className="pointer-events-none absolute left-2 [&_svg]:size-3.5 max-md:[&_svg]:size-4">
        {Icons.search}
      </span>
      <input
        type="search"
        {...p}
        className="h-7 w-full rounded-md border border-line bg-bg pr-2 pl-7 text-[13px] text-ink outline-none placeholder:text-sub focus:border-blue max-md:h-10 max-md:pl-8 max-md:text-base"
      />
    </span>
  );
}

/** Polska odmiana: plural(5, ['zadanie', 'zadania', 'zadań']). */
export function plural(n: number, [one, few, many]: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const w = n === 1 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  return `${n} ${w}`;
}

type Tone = 'grey' | 'blue' | 'green' | 'amber' | 'red' | 'agent';
const TONES: Record<Tone, string> = {
  grey: 'bg-soft text-sub',
  blue: 'bg-bluebg text-blue',
  green: 'bg-greenbg text-green',
  amber: 'bg-amberbg text-amber',
  red: 'bg-redbg text-red',
  agent: 'bg-agentbg text-agent',
};
export function Lozenge({ tone = 'grey', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-block rounded-[3px] px-1.5 text-[11px] leading-[18px] font-bold whitespace-nowrap uppercase',
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Avatar({ name, color, size = 28 }: { name: string; color: string; size?: number }) {
  return (
    <span
      title={name}
      className="inline-grid shrink-0 place-items-center rounded-full font-semibold"
      style={{
        width: size,
        height: size,
        background: color,
        // Kolory z tokenów motywu (np. agent) mają własny kolor tekstu; kolory awatarów są ciemne.
        color: color.startsWith('var(') ? 'var(--on-accent)' : '#fff',
        fontSize: size * 0.4,
      }}
    >
      {initials(name)}
    </span>
  );
}

export function Alert({
  tone = 'red',
  children,
}: {
  tone?: 'red' | 'blue' | 'amber' | 'green';
  children: ReactNode;
}) {
  const t = { red: 'bg-redbg', blue: 'bg-bluebg', amber: 'bg-amberbg', green: 'bg-greenbg' }[tone];
  return (
    <div
      role={tone === 'red' ? 'alert' : 'status'}
      className={cx('mb-4 rounded px-3 py-2 text-sm text-ink', t)}
    >
      {children}
    </div>
  );
}

export type DialogTone = 'blue' | 'agent' | 'green' | 'amber' | 'red' | 'grey';
const ICON_TONES: Record<DialogTone, string> = {
  blue: 'bg-bluebg text-blue',
  agent: 'bg-agentbg text-agent',
  green: 'bg-greenbg text-green',
  amber: 'bg-amberbg text-amber',
  red: 'bg-redbg text-red',
  grey: 'bg-soft text-sub',
};
const SIZES = {
  sm: 'sm:w-[min(440px,calc(100%-32px))]',
  md: 'sm:w-[min(580px,calc(100%-32px))]',
  lg: 'sm:w-[min(780px,calc(100%-32px))]',
  xl: 'sm:w-[min(1040px,calc(100%-32px))]',
} as const;

/**
 * Okno dialogowe: nagłówek z ikoną, tytułem i opisem, przewijana treść (opcjonalnie z panelem
 * bocznym), stopka z podpowiedzią po lewej i akcjami po prawej. Na telefonie wysuwa się od dołu.
 */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  icon,
  tone = 'blue',
  size = 'md',
  wide,
  aside,
  children,
  footer,
  footerNote,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  tone?: DialogTone;
  size?: keyof typeof SIZES;
  /** Zgodność wstecz: to samo co size="xl". */
  wide?: boolean;
  /** Panel po prawej (np. podsumowanie na żywo); na wąskim ekranie trafia pod treść. */
  aside?: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  footerNote?: ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="ap-overlay fixed inset-0 z-40 bg-[rgba(9,30,66,.5)] backdrop-blur-[2px]" />
        <D.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cx(
            'ap-dialog fixed z-40 flex flex-col overflow-hidden border border-line bg-bg shadow-[0_24px_64px_-12px_rgba(9,30,66,.45),0_0_0_1px_rgba(9,30,66,.04)] outline-none',
            'inset-x-0 bottom-0 max-h-[92dvh] rounded-t-2xl',
            'sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:max-h-[min(88dvh,880px)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl',
            SIZES[wide ? 'xl' : size],
          )}
        >
          <header className="flex items-start gap-3.5 pt-5 pr-14 pb-4 pl-6">
            {icon ? (
              <span
                className={cx(
                  'grid size-10 shrink-0 place-items-center rounded-lg [&_svg]:size-5',
                  ICON_TONES[tone],
                )}
              >
                {icon}
              </span>
            ) : null}
            <div className="min-w-0 flex-1 pt-0.5">
              <D.Title className="text-lg leading-snug font-semibold tracking-[-0.01em] break-words">
                {title}
              </D.Title>
              {description ? (
                <D.Description className="mt-0.5 text-[13px] leading-relaxed text-sub">
                  {description}
                </D.Description>
              ) : null}
            </div>
          </header>
          <div
            className={cx(
              'min-h-0 flex-1 overflow-auto border-t border-line',
              aside ? 'grid md:grid-cols-[minmax(0,1fr)_280px]' : '',
            )}
          >
            <div className="min-w-0 px-6 py-5">{children}</div>
            {aside ? (
              <aside className="border-t border-line bg-side px-5 py-5 md:border-t-0 md:border-l">
                <div className="md:sticky md:top-5">{aside}</div>
              </aside>
            ) : null}
          </div>
          <footer className="flex flex-wrap items-center gap-2 border-t border-line bg-side px-6 py-3.5">
            <div className="min-w-0 flex-1 text-xs text-sub">{footerNote}</div>
            <div className="flex flex-wrap justify-end gap-2">{footer}</div>
          </footer>
          {/* Na końcu DOM: fokus po otwarciu trafia do treści, a nie do zamykania. */}
          <D.Close
            aria-label="Zamknij"
            className="absolute top-4 right-4 grid size-8 cursor-pointer place-items-center rounded-md text-sub transition hover:bg-hover hover:text-ink"
          >
            {Icons.close}
          </D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Sekcja okna: tytuł, opcjonalny numer kroku i zdanie wyjaśnienia. */
export function DialogSection({
  title,
  description,
  step,
  children,
}: {
  title: string;
  description?: ReactNode;
  step?: number;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mb-7 last:mb-0">
      <div className="mb-3 flex items-start gap-2.5">
        {step ? (
          <span
            aria-hidden
            className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-bluebg text-[11px] font-bold text-blue"
          >
            {step}
          </span>
        ) : null}
        <div className="min-w-0">
          <h3 id={id} className="text-sm font-semibold">
            {step ? <span className="sr-only">Krok {step}: </span> : null}
            {title}
          </h3>
          {description ? <p className="mt-0.5 text-[13px] leading-relaxed text-sub">{description}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

const CALLOUT_ICONS = { blue: Icons.info, amber: Icons.warn, red: Icons.warn, green: Icons.checkCircle };
/** Wyróżniona informacja z ikoną; mocniejsza wersja Alert do treści okien. */
export function Callout({
  tone = 'blue',
  title,
  children,
  live,
}: {
  tone?: 'blue' | 'amber' | 'red' | 'green';
  title?: string;
  children?: ReactNode;
  /** Ogłaszaj czytnikom ekranu (komunikaty po akcji). */
  live?: boolean;
}) {
  const t = {
    blue: 'border-blue/25 bg-bluebg [&>span]:text-blue',
    amber: 'border-amber/30 bg-amberbg [&>span]:text-amber',
    red: 'border-red/30 bg-redbg [&>span]:text-red',
    green: 'border-green/30 bg-greenbg [&>span]:text-green',
  }[tone];
  return (
    <div
      role={live ? (tone === 'red' ? 'alert' : 'status') : undefined}
      className={cx(
        'mb-4 flex gap-2.5 rounded-lg border px-3.5 py-3 text-[13px] leading-relaxed last:mb-0',
        t,
      )}
    >
      <span className="mt-0.5 shrink-0">{CALLOUT_ICONS[tone]}</span>
      <div className="min-w-0">
        {title ? <p className="font-semibold text-ink">{title}</p> : null}
        {children ? <div className="text-ink/85">{children}</div> : null}
      </div>
    </div>
  );
}

/** Lista etykieta → wartość, np. podsumowanie przed zapisem. */
export function SummaryList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-sub">{k}</dt>
          <dd className="min-w-0 font-medium break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Nagłówek panelu bocznego okna. */
export function AsideTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-3 text-xs font-semibold tracking-wide text-sub uppercase">{children}</h3>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid min-w-6 place-items-center rounded-md border border-line border-b-2 bg-bg px-1.5 py-px font-sans text-[11px] font-semibold text-sub">
      {children}
    </kbd>
  );
}

export type RadioCardOption<T extends string | number> = {
  value: T;
  label: string;
  description?: ReactNode;
  badge?: ReactNode;
};

/** Wybór jednej opcji jako karty z opisem (zamiast gołego radio albo listy rozwijanej). */
export function RadioCards<T extends string | number>({
  legend,
  value,
  onChange,
  options,
  columns = 1,
  hideLegend,
}: {
  legend: string;
  value: T;
  onChange: (v: T) => void;
  options: RadioCardOption<T>[];
  columns?: 1 | 2 | 3;
  hideLegend?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="mb-4">
      <legend className={hideLegend ? 'sr-only' : 'mb-1.5 text-xs font-semibold text-sub'}>{legend}</legend>
      <div className={cx('grid gap-2', columns === 2 && 'sm:grid-cols-2', columns === 3 && 'sm:grid-cols-3')}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <label
              key={String(o.value)}
              className={cx(
                'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition',
                on
                  ? 'border-blue bg-bluebg shadow-[inset_0_0_0_1px_var(--blue)]'
                  : 'border-line hover:border-sub/50 hover:bg-soft',
              )}
            >
              <input
                type="radio"
                name={name}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--blue)]"
                checked={on}
                onChange={() => onChange(o.value)}
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {o.label}
                  {o.badge}
                </span>
                {o.description ? (
                  <span className="mt-0.5 block text-xs leading-relaxed text-sub">{o.description}</span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Kopiowanie do schowka z potwierdzeniem w przycisku. */
export function CopyButton({
  text,
  label = 'Kopiuj',
  variant = 'default',
  onCopied,
}: {
  text: string;
  label?: string;
  variant?: Variant;
  onCopied?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant={variant}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        onCopied?.();
        window.setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? Icons.check : Icons.copy}
      <span aria-live="polite">{copied ? 'Skopiowano' : label}</span>
    </Button>
  );
}

/**
 * Potwierdzenie akcji (zamiast window.confirm): co się stanie, czego dotyczy i czy da się to cofnąć.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  icon,
  tone = 'red',
  confirmLabel,
  onConfirm,
  busy,
  error,
  children,
  irreversible,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  tone?: 'red' | 'amber' | 'blue';
  confirmLabel: string;
  onConfirm: () => void;
  busy?: boolean;
  error?: string | null;
  children?: ReactNode;
  /** Pokaż w stopce, że akcji nie da się cofnąć. */
  irreversible?: boolean;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      tone={tone}
      icon={icon ?? Icons.warn}
      title={title}
      description={description}
      footerNote={
        irreversible ? (
          <span className="inline-flex items-center gap-1 text-red">{Icons.warn} Tego nie da się cofnąć</span>
        ) : null
      }
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button variant={tone === 'red' ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {error ? <Alert>{error}</Alert> : null}
      {children}
    </Modal>
  );
}

export function PageHeader({
  crumb,
  title,
  actions,
  keepTitle,
}: {
  crumb: string;
  title: string;
  actions?: ReactNode;
  /** Pokaż tytuł także na telefonie (strony szczegółów, gdzie górny pasek ma tylko nazwę sekcji). */
  keepTitle?: boolean;
}) {
  return (
    <div className="mb-4">
      <div className="mb-1 text-[13px] text-sub max-md:hidden">{crumb}</div>
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Na telefonie tytuł sekcji jest w górnym pasku; tu zostaje dla czytników ekranu. */}
        <h1
          className={cx(
            'text-2xl leading-tight font-semibold tracking-[-0.01em]',
            keepTitle ? 'max-md:text-xl' : 'max-md:sr-only',
          )}
        >
          {title}
        </h1>
        <span className="flex-1" />
        {actions}
      </div>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid place-items-center rounded-md border border-dashed border-line px-6 py-16 text-center">
      <div className="max-w-md">
        <h2 className="mb-1 text-base font-semibold">{title}</h2>
        <p className="text-sub">{children}</p>
      </div>
    </div>
  );
}

/** Przełącznik kilku wariantów (np. zakładki listy, filtr autora). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { v: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="inline-flex rounded-[3px] bg-soft p-0.5">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          aria-pressed={value === o.v}
          onClick={() => onChange(o.v)}
          className={cx(
            'h-7 cursor-pointer rounded-[3px] px-3 text-[13px] font-medium',
            value === o.v ? 'bg-bg text-blue shadow-sm' : 'text-sub hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

export { cx };
