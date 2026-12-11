/**
 * Znak aplikacji: dwie kolumny tablicy i karta w ruchu (zadanie, które podejmuje agent).
 * Kolory z tokenów motywu, więc znak działa w jasnym i ciemnym motywie. Ten sam rysunek jest w app/icon.svg.
 */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className={className}>
      <rect width="24" height="24" rx="6" fill="var(--blue)" />
      <g fill="var(--on-accent)">
        <rect x="6" y="6" width="4.5" height="12" rx="2.25" />
        <rect x="13.5" y="6" width="4.5" height="6.5" rx="2.25" />
        <circle cx="15.75" cy="16" r="2.25" />
      </g>
    </svg>
  );
}
