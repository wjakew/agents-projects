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

/**
 * Znak składający się przy wejściu (ekrany logowania): kafel wskakuje, kolumny tablicy rosną,
 * a karta odrywa się od lewej kolumny i przeskakuje na prawą; na koniec błysk i fala wokół znaku.
 * Animacja jest jednorazowa i czysto CSS (klasy ap-logo-* w globals.css); przy ograniczeniu ruchu
 * znak od razu jest w stanie końcowym.
 */
export function LogoIntro({ size = 48, className }: { size?: number; className?: string }) {
  return (
    <span
      className={`ap-logo-intro relative inline-grid ${className ?? ''}`}
      style={{ width: size, height: size }}
    >
      <span aria-hidden className="ap-logo-ring" />
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="relative">
        <defs>
          <clipPath id="ap-logo-clip">
            <rect width="24" height="24" rx="6" />
          </clipPath>
          <linearGradient id="ap-logo-shine-g" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset=".5" stopColor="#fff" stopOpacity=".55" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g className="ap-logo-tile">
          <rect width="24" height="24" rx="6" fill="var(--blue)" />
          <g fill="var(--on-accent)">
            <rect className="ap-logo-col-a" x="6" y="6" width="4.5" height="12" rx="2.25" />
            <rect className="ap-logo-col-b" x="13.5" y="6" width="4.5" height="6.5" rx="2.25" />
            <circle className="ap-logo-card" cx="15.75" cy="16" r="2.25" />
          </g>
          <g clipPath="url(#ap-logo-clip)">
            <rect
              className="ap-logo-shine"
              x="-12"
              y="-6"
              width="8"
              height="36"
              fill="url(#ap-logo-shine-g)"
            />
          </g>
        </g>
      </svg>
    </span>
  );
}
