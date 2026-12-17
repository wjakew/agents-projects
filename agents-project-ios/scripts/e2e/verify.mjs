/**
 * Po teście UI: czy zmiany z aplikacji dotarły na serwer (odczyt kluczem agenta testowego).
 * Zmienne z pliku .build/e2e/env (scripts/e2e.sh) i AP_E2E_API.
 */
const base = `${process.env.AP_E2E_API}/api/v1`;
const key = process.env.AP_E2E_AGENT_KEY;
const run = process.env.AP_E2E_RUN;

async function get(path) {
  const res = await fetch(base + path, { headers: { authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return res.json();
}
const items = (v) => (Array.isArray(v) ? v : (v.items ?? v.data ?? []));

const failures = [];
const task = items(await get(`/tasks?q=${encodeURIComponent(`Zadanie E2E ${run}`)}`));
if (!task.some((t) => t.title === `Zadanie E2E ${run}`)) failures.push('brak zadania utworzonego w aplikacji');
const accepted = await get('/tasks/WEB-3');
const title = accepted.task?.title ?? accepted.title;
if (title !== process.env.AP_E2E_PROPOSAL_TITLE) failures.push(`propozycja nie została zastosowana (WEB-3: ${title})`);
const notes = items(await get(`/notes?q=${encodeURIComponent(`Notatka E2E ${run}`)}`));
if (!notes.some((n) => n.title === `Notatka E2E ${run}`)) failures.push('brak notatki utworzonej w aplikacji');

if (failures.length) {
  console.error(`Serwer: ${failures.join('; ')}`);
  process.exit(1);
}
console.log('Serwer: zadanie, zaakceptowana propozycja i notatka zapisane');
