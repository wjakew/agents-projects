/**
 * Przygotowanie serwera testowego dla testów end-to-end (wywołuje scripts/e2e.sh, po migracjach i utworzeniu
 * administratora przez `create-admin`):
 * 1. weryfikacja dwuetapowa konta testowego (sekret TOTP zna tylko ten skrypt i test UI),
 * 2. zasady aplikacji mobilnej bez Face ID i App Attest (symulator nie ma App Attest),
 * 3. klucz aplikacji i link połączenia,
 * 4. dane przykładowe z `scripts/seed-dev.mjs` monorepo,
 * 5. agent w trybie szkiców z kluczem API i jego propozycja zmiany zadania.
 * Wynik: plik ze zmiennymi AP_E2E_* (ścieżka w AP_E2E_ENV_OUT) dla testu UI.
 *
 * Zmienne: AP_E2E_API (np. http://localhost:54100), AP_E2E_EMAIL, AP_E2E_PASSWORD, AP_MONOREPO, AP_E2E_ENV_OUT.
 */
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';

const origin = need('AP_E2E_API');
const base = `${origin}/api/v1`;
const email = need('AP_E2E_EMAIL');
const password = need('AP_E2E_PASSWORD');
const monorepo = need('AP_MONOREPO');
const out = need('AP_E2E_ENV_OUT');

function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Brak zmiennej ${name}`);
  return v;
}

// ---------------------------------------------------------------------------------------------------------
// TOTP (RFC 6238, SHA1, 30 s, 6 cyfr). Serwer przyjmuje kod z sąsiedniego okna, ale każdy krok tylko raz.

function base32(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/[\s=]/g, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
}

function totpAt(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const stepNow = () => Math.floor(Date.now() / 30_000);
let lastStep = 0;

/** Kod dla pierwszego nieużytego kroku; czeka, gdy ten krok jest dalej niż następne okno. */
async function nextCode(secret) {
  const step = Math.max(stepNow(), lastStep + 1);
  while (stepNow() < step - 1) await new Promise((r) => setTimeout(r, 500));
  lastStep = step;
  return totpAt(secret, step);
}

// ---------------------------------------------------------------------------------------------------------
// Sesja przeglądarki (ciasteczka) i klucz agenta

const cookies = new Map();
async function call(method, path, body, { bearer, expect } = {}) {
  const headers = { 'content-type': 'application/json', origin };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  else headers.cookie = [...cookies.values()].join('; ');
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    cookies.set(pair.split('=')[0], pair);
  }
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok || (expect && res.status !== expect))
    throw new Error(`${method} ${path}: ${res.status} ${data?.detail ?? data?.title ?? ''}`);
  return data;
}

// 1. Weryfikacja dwuetapowa (konto z create-admin jej nie ma: logowanie kończy się konfiguracją).
const login = await call('POST', '/auth/login', { email, password });
if (login.status !== 'ok') throw new Error(`Nieoczekiwany wynik logowania: ${login.status}`);
const { secret } = await call('POST', '/auth/totp/setup');
await call('POST', '/auth/totp/enable', { code: await nextCode(secret) });
const me = await call('GET', '/auth/me');
if (me.setup) throw new Error(`Konto nadal wymaga konfiguracji: ${me.setup}`);

// 2. Zasady aplikacji mobilnej.
await call('PATCH', '/mobile/admin/settings', {
  enabled: true,
  requireBiometric: false,
  requireAttest: false,
});

// 3. Klucz aplikacji: link agentsproject://connect?server=<WEB_ORIGIN>&key=ap_app_…
const appKey = await call('POST', '/mobile/admin/keys', { name: 'Testy end-to-end' });

// 4. Dane przykładowe z monorepo. Seed wysyła Origin http://localhost:3000, a serwer testowy przyjmuje tylko
// swój WEB_ORIGIN: pośrednik podmienia nagłówek, żeby nie zmieniać skryptu w monorepo.
const target = new URL(origin);
const proxy = http.createServer((req, res) => {
  const headers = { ...req.headers, host: target.host };
  if (headers.origin) headers.origin = origin;
  const up = http.request(
    { hostname: target.hostname, port: target.port, path: req.url, method: req.method, headers },
    (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    },
  );
  up.on('error', () => res.writeHead(502).end());
  req.pipe(up);
});
await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
const code = await nextCode(secret);
const seed = await new Promise((resolve) => {
  const child = spawn(process.execPath, [join(monorepo, 'scripts/seed-dev.mjs')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      SEED_API_URL: `http://127.0.0.1:${proxy.address().port}/api/v1`,
      DEV_ADMIN_EMAIL: email,
      DEV_ADMIN_PASSWORD: password,
      DEV_ADMIN_TOTP_SECRET: '',
      TOTP_CODE: code,
    },
  });
  child.on('exit', (status) => resolve(status));
});
proxy.close();
if (seed !== 0) throw new Error(`Seed zakończył się kodem ${seed}`);

// 5. Agent w trybie szkiców: jego zapis czeka na decyzję człowieka jako propozycja.
const created = await call('POST', '/agents', {
  name: 'Agent testów E2E',
  description: 'Tworzy propozycje do testów end-to-end aplikacji iOS',
  permissions: {
    projects: ['read'],
    tasks: ['read', 'create', 'update'],
    notes: ['read', 'create', 'update'],
    diagrams: ['read'],
    artifacts: ['read'],
    files: ['read'],
    users: ['read'],
  },
  scope: { mode: 'all', projectKeys: [], leadId: null, standalone: true },
  mode: 'draft',
  keyExpiresInDays: 30,
});
const proposalTitle = 'Formularz kontaktowy z reCAPTCHA v3';
await call(
  'PATCH',
  '/tasks/WEB-3',
  { title: proposalTitle },
  { bearer: created.secret, expect: 202 },
);

const env = {
  AP_E2E_LINK: appKey.connectUri,
  AP_E2E_EMAIL: email,
  AP_E2E_PASSWORD: password,
  AP_E2E_TOTP_SECRET: secret,
  AP_E2E_TOTP_LAST_STEP: String(lastStep),
  AP_E2E_PROPOSAL_TITLE: proposalTitle,
  AP_E2E_AGENT: created.agent.name,
  // Tylko dla verify.mjs (sprawdzenie zapisów po teście); nie trafia do procesu testów UI.
  AP_E2E_AGENT_KEY: created.secret,
  AP_E2E_RUN: new Date().toISOString().slice(0, 16).replace('T', ' '),
};
writeFileSync(
  out,
  `${Object.entries(env)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
    .join('\n')}\n`,
  { mode: 0o600 },
);
console.log(`Serwer testowy gotowy: konto z TOTP, klucz aplikacji ${appKey.key.prefix}…, dane z seedu, propozycja agenta.`);
