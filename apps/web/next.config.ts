import path from 'node:path';
import type { NextConfig } from 'next';

const api = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  output: 'standalone',
  // Osobny katalog budowania dla drugiego serwera dev w tym samym folderze (np. równoległa sesja).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
  // Przeglądarka rozmawia tylko z Next.js; /api/* trafia do NestJS. Ciasteczko sesji jest first-party.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
  async headers() {
    const common = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    ];
    return [
      {
        // Wszystko poza artefaktami: bez osadzania w ramkach.
        source: '/((?!api/v1/artifacts/).*)',
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }, ...common],
      },
      {
        // HTML artefaktu osadza tylko aplikacja (API ustawia SAMEORIGIN i CSP sandbox, ADR-019).
        source: '/api/v1/artifacts/:path*',
        headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }],
      },
    ];
  },
};

export default config;
