import type { ProblemDto } from '@ap/shared';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
  }
}

/** Klient API dla komponentów klienckich. Ścieżki względne idą przez rewrite Next.js do NestJS. */
export async function api<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: 'same-origin',
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const p = (data ?? {}) as Partial<ProblemDto>;
    const fieldErrors = Object.fromEntries((p.errors ?? []).map((e) => [e.path, e.message]));
    throw new ApiError(
      res.status,
      p.detail ?? p.title ?? 'Coś poszło nie tak. Spróbuj ponownie.',
      fieldErrors,
    );
  }
  return data as T;
}

/** Cel przekierowania po logowaniu: tylko ścieżka w tej samej aplikacji (bez /\\evil.com, //evil.com). */
export function safeNext(next: string | null): string {
  if (!next?.startsWith('/') || /[\\\s]/.test(next) || next.startsWith('//')) return '/';
  try {
    const base = 'https://app.invalid';
    const u = new URL(next, base);
    return u.origin === base ? u.pathname + u.search + u.hash : '/';
  } catch {
    return '/';
  }
}
