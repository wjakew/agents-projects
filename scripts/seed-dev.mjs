/**
 * Dane przykładowe do lokalnego developmentu: projekty, zadania, notatki.
 * Wymaga działającego API (pnpm dev) i konta DEV_ADMIN_EMAIL z .env z włączoną weryfikacją dwuetapową
 * (zaloguj się raz w przeglądarce i dokończ konfigurację konta).
 * Drugi krok logowania: DEV_ADMIN_TOTP_SECRET w .env (klucz pokazany przy konfiguracji) albo TOTP_CODE=123456.
 * Użycie: pnpm seed:dev
 */
import { createHmac } from 'node:crypto';

const base = process.env.SEED_API_URL ?? 'http://localhost:4000/api/v1';
const email = process.env.DEV_ADMIN_EMAIL;
const password = process.env.DEV_ADMIN_PASSWORD;
if (!email || !password)
  throw new Error('Ustaw DEV_ADMIN_EMAIL i DEV_ADMIN_PASSWORD w .env (konto z kreatora /welcome)');

/** Kod TOTP (RFC 6238, SHA1, 30 s, 6 cyfr) z sekretu base32. */
function totp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/[\s=]/g, '').toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const cookies = new Map();
let cookie = '';
async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const [name] = pair.split('=');
    cookies.set(name, pair);
  }
  cookie = [...cookies.values()].join('; ');
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data?.detail ?? data?.title}`);
  return data;
}

const login = await call('POST', '/auth/login', { email, password });
if (login.status === 'totp_required') {
  const secret = process.env.DEV_ADMIN_TOTP_SECRET;
  const code = process.env.TOTP_CODE ?? (secret ? totp(secret) : null);
  if (!code)
    throw new Error('Konto ma TOTP: ustaw DEV_ADMIN_TOTP_SECRET w .env albo uruchom z TOTP_CODE=123456');
  await call('POST', '/auth/login/totp', { code });
} else if ((await call('GET', '/auth/me')).setup) {
  throw new Error(
    'Konto wymaga konfiguracji: zaloguj się w przeglądarce, ustaw hasło i weryfikację dwuetapową',
  );
}
const existing = await call('GET', '/projects?status=all');
if (existing.some((p) => p.key === 'WEB')) {
  console.log('Dane przykładowe już są (projekt WEB istnieje).');
  process.exit(0);
}
const me = await call('GET', '/auth/me');
const people = await call('GET', '/principals');
const other = people.find((p) => p.id !== me.id)?.id ?? null;

await call('POST', '/projects', {
  key: 'WEB',
  name: 'Strona www 2.0',
  description:
    '## Cel\nNowa strona firmowa z blogiem i formularzem kontaktowym.\n\n- start: grudzień\n- premiera: **luty**',
  memberIds: other ? [other] : [],
});
await call('POST', '/projects', {
  key: 'OPS',
  name: 'Infrastruktura',
  description: 'Serwery, kopie zapasowe, monitoring.',
});

const tasks = [
  ['Makieta strony głównej', 'WEB', 'done', 'high', me.id],
  ['Wybór szablonu bloga', 'WEB', 'in_review', 'medium', other],
  ['Formularz kontaktowy z reCAPTCHA', 'WEB', 'in_progress', 'high', me.id],
  ['Teksty na podstronę „O nas”', 'WEB', 'todo', 'medium', other],
  ['Migracja starych wpisów', 'WEB', 'todo', 'low', null],
  ['Konfiguracja kopii zapasowych bazy', 'OPS', 'in_progress', 'high', me.id],
  ['Alerty dyskowe w monitoringu', 'OPS', 'todo', 'medium', null],
  ['Odnowić domenę firmową', null, 'todo', 'high', me.id],
  ['Zamówić nowe laptopy', null, 'todo', 'low', other],
];
for (const [title, projectKey, status, priority, assigneeId] of tasks)
  await call('POST', '/tasks', { title, projectKey, status, priority, assigneeId, description: '' });

await call('POST', '/notes', {
  title: 'Spotkanie startowe',
  projectKey: 'WEB',
  body: '## Ustalenia\n- termin premiery **15 lutego**\n- blog na starcie z 5 wpisami\n\n## Do decyzji\n- [ ] hosting\n- [x] domena',
});
await call('POST', '/notes', {
  title: 'Hasła do paneli trzymamy w menedżerze haseł',
  body: 'Nie zapisujemy haseł w notatkach ani zadaniach.',
});
await call('PATCH', '/notes/N-2', { pinned: true });
console.log(`Gotowe: 2 projekty, ${tasks.length} zadań, 2 notatki.`);
