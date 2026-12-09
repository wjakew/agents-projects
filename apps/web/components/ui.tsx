'use client';

import { initials } from '@ap/shared';
import * as D from '@radix-ui/react-dialog';
import {
  type ButtonHTMLAttributes,
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from 'react';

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
        'inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[3px] px-3 font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-50',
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
export function FilterInput({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="search"
      {...p}
      className={cx(
        'h-8 rounded-[3px] border border-line bg-bg px-2 text-sm outline-none placeholder:text-sub focus:border-blue',
        className ?? 'w-56',
      )}
    />
  );
}

/** Polska odmiana: plural(5, ['zadanie', 'zadania', 'zadań']). */
export function plural(n: number, [one, few, many]: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const w = n === 1 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  return `${n} ${w}`;
}

export function Select({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cx(control, className)} />;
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

export function Modal({
  open,
  onOpenChange,
  title,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  children: ReactNode;
  footer: ReactNode;
  wide?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-30 bg-[rgba(9,30,66,.45)]" />
        <D.Content
          aria-describedby={undefined}
          className={cx(
            'fixed top-1/2 left-1/2 z-40 max-h-[90vh] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-md bg-bg shadow-[0_8px_24px_rgba(9,30,66,.3)]',
            wide ? 'w-[min(960px,calc(100%-32px))]' : 'w-[min(560px,calc(100%-32px))]',
          )}
        >
          <D.Title className="px-5 pt-5 pb-1 text-xl font-semibold">{title}</D.Title>
          <div className="px-5 py-2">{children}</div>
          <div className="flex justify-end gap-2 px-5 py-4">{footer}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function PageHeader({ crumb, title, actions }: { crumb: string; title: string; actions?: ReactNode }) {
  return (
    <div className="mb-4">
      <div className="mb-1 text-[13px] text-sub">{crumb}</div>
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="text-2xl leading-tight font-semibold tracking-[-0.01em]">{title}</h1>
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

export { cx };
