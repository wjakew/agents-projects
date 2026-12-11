import { type NextRequest, NextResponse } from 'next/server';

const PUBLIC = ['/login', '/invite', '/reset-password', '/welcome'];
const DEV = process.env.NODE_ENV !== 'production';

/**
 * Content-Security-Policy z jednorazowym nonce (Next.js dokleja go do własnych skryptów).
 * img-src bez obcych domen: obrazki z markdownu agentów nie mogą śledzić czytających (piksele).
 */
function csp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${DEV ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${DEV ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Szybkie przekierowanie bez sesji i nagłówek CSP. Właściwą weryfikację robi API przy każdym żądaniu. */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isPublic = PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!isPublic && !req.cookies.has('ap_session')) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  const nonce = btoa(crypto.randomUUID());
  const policy = csp(nonce);
  const headers = new Headers(req.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', policy);
  return res;
}

export const config = { matcher: ['/((?!api|_next|favicon.ico|icon.svg).*)'] };
