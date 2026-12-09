/**
 * Dane do testu obciążeniowego na środowisku testowym (nigdy na produkcji):
 * projekt LOAD, zadania startowe i agenci „Load 01…25” z pełnymi uprawnieniami w projekcie LOAD.
 * Klucze API zapisuje do keys.json (plik jest w .gitignore). Po teście usuń agentów w panelu.
 *
 *   BASE_URL=https://staging.example.com ADMIN_EMAIL=… ADMIN_PASSWORD=… node scripts/load/seed.mjs
 */
import { writeFileSync } from 'node:fs';

const BASE = `${process.env.BASE_URL ?? 'http://localhost:4000'}/api/v1`;
const AGENTS = Number(process.env.AGENTS ?? 25);
const TASKS = Number(process.env.TASKS ?? 300);
const OUT = process.env.KEYS_FILE ?? new URL('./keys.json', import.meta.url).pathname;

async function call(cookie, method, path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && attempt < 10) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    const data = res.status === 204 ? null : await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  }
}

const login = await fetch(`${BASE}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }),
});
if (!login.ok) throw new Error(`Logowanie: ${login.status}`);
const cookie = login.headers.get('set-cookie').split(';')[0];

const projects = await call(cookie, 'GET', '/projects');
if (!projects.some((p) => p.key === 'LOAD'))
  await call(cookie, 'POST', '/projects', { key: 'LOAD', name: 'Test obciążeniowy' });

const words = ['raport', 'wdrożenie', 'błąd', 'migracja', 'klient', 'faktura', 'test'];
for (let i = 0; i < TASKS; i += 10)
  await Promise.all(
    Array.from({ length: Math.min(10, TASKS - i) }, (_, j) =>
      call(cookie, 'POST', '/tasks', {
        title: `${words[(i + j) % words.length]} ${i + j + 1}`,
        projectKey: 'LOAD',
        description: `Zadanie startowe ${i + j + 1} do testu obciążeniowego.`,
      }),
    ),
  );

// Agent pracujący z zadaniami: czyta projekty i notatki, tworzy i zmienia zadania (komentarze w ramach tasks).
const permissions = {
  projects: ['read'],
  tasks: ['read', 'create', 'update'],
  notes: ['read'],
  files: ['read'],
  users: ['read'],
};
const keys = [];
for (let i = 1; i <= AGENTS; i++) {
  const r = await call(cookie, 'POST', '/agents', {
    name: `Load ${String(i).padStart(2, '0')}`,
    description: 'Agent testu obciążeniowego (scripts/load). Usuń po teście.',
    permissions,
    scope: { mode: 'projects', projectKeys: ['LOAD'], standalone: false },
    keyExpiresInDays: 30,
  });
  keys.push(r.secret);
}
writeFileSync(OUT, JSON.stringify(keys, null, 2), { mode: 0o600 });
console.log(`Projekt LOAD, ${TASKS} zadań, ${AGENTS} agentów. Klucze: ${OUT}`);
