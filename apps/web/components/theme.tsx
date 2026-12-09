'use client';

import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'system';
export const THEME_LABELS: Record<Theme, string> = {
  light: 'Jasny',
  dark: 'Ciemny',
  system: 'Systemowy',
};
const KEY = 'ap-theme';

function apply(t: Theme) {
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

/** Motyw: jasny, ciemny albo zgodny z systemem; wybór zapamiętany w przeglądarce. */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>('system');
  useEffect(() => {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark') setThemeState(t);
    const sync = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const v = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system';
      setThemeState(v);
      apply(v);
    };
    const local = (e: Event) => setThemeState((e as CustomEvent<Theme>).detail);
    window.addEventListener('storage', sync);
    window.addEventListener('ap-theme', local);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('ap-theme', local);
    };
  }, []);
  const setTheme = useCallback((t: Theme) => {
    if (t === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
    apply(t);
    setThemeState(t);
    window.dispatchEvent(new CustomEvent('ap-theme', { detail: t }));
  }, []);
  /** Przełącza jasny ↔ ciemny względem tego, co widać teraz. */
  const toggle = useCallback(() => {
    const dark =
      document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    setTheme(dark ? 'light' : 'dark');
  }, [setTheme]);
  return { theme, setTheme, toggle };
}

export function ThemeSelect() {
  const { theme, setTheme } = useTheme();
  return (
    <fieldset className="px-4 py-2">
      <legend className="mb-1 text-xs font-semibold text-sub">Motyw</legend>
      <div className="inline-flex rounded-[3px] bg-soft p-0.5">
        {(Object.keys(THEME_LABELS) as Theme[]).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={theme === t}
            onClick={() => setTheme(t)}
            className={
              theme === t
                ? 'h-7 cursor-pointer rounded-[3px] bg-bg px-2 text-[13px] font-medium text-blue shadow-sm'
                : 'h-7 cursor-pointer rounded-[3px] px-2 text-[13px] text-sub hover:text-ink'
            }
          >
            {THEME_LABELS[t]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
