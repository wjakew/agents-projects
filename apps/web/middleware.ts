import { type NextRequest, NextResponse } from 'next/server';

const PUBLIC = ['/login', '/invite', '/reset-password'];

/** Szybkie przekierowanie bez sesji. Właściwą weryfikację robi API przy każdym żądaniu. */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (req.cookies.has('ap_session')) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!api|_next|favicon.ico).*)'] };
