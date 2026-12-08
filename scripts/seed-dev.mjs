/**
 * Dane przykładowe do lokalnego developmentu: projekty, zadania, notatki.
 * Wymaga działającego API (pnpm dev) i konta DEV_ADMIN_EMAIL z .env.
 * Użycie: pnpm seed:dev
 */
const base = process.env.SEED_API_URL ?? 'http://localhost:4000/api/v1';
const email = process.env.DEV_ADMIN_EMAIL;
const password = process.env.DEV_ADMIN_PASSWORD;
if (!email || !password) throw new Error('Ustaw DEV_ADMIN_EMAIL i DEV_ADMIN_PASSWORD w .env');

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data?.detail ?? data?.title}`);
  return data;
}

await call('POST', '/auth/login', { email, password });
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
