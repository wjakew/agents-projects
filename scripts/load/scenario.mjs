/**
 * Wspólny scenariusz agenta dla k6 (agents.k6.js) i runnera Node (run.mjs).
 * Jedna iteracja = to, co typowy agent robi w pętli: sprawdza zmiany, czyta listę i zadanie,
 * szuka, czasem tworzy zadanie, zmienia status albo komentuje. Tempo mieści się w limitach
 * klucza (120 żądań i 30 zapisów na minutę), więc test mierzy wydajność, a nie limity.
 */
export const PROJECT = 'LOAD';
export const THINK_MS = 2500;
const STATUSES = ['todo', 'in_progress', 'in_review', 'done'];
const WORDS = ['raport', 'wdrożenie', 'błąd', 'migracja', 'klient', 'faktura', 'test'];

/** Zwraca listę kroków: [nazwa, metoda, ścieżka, body?]. state: { cursor, keys[] } danego agenta. */
export function iteration(state, rnd = Math.random) {
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const key = state.keys.length ? pick(state.keys) : `${PROJECT}-1`;
  const steps = [
    ['events', 'GET', `/events?after=${state.cursor ?? 0}&limit=50`],
    ['tasks_list', 'GET', `/tasks?project=${PROJECT}&status=${pick(STATUSES)}`],
    ['task_get', 'GET', `/tasks/${key}`],
    ['search', 'GET', `/search?q=${encodeURIComponent(pick(WORDS))}`],
  ];
  const r = rnd();
  if (r < 0.2)
    steps.push([
      'task_create',
      'POST',
      '/tasks',
      {
        title: `Zadanie agenta: ${pick(WORDS)} ${Math.floor(rnd() * 1e6)}`,
        projectKey: PROJECT,
        description: 'Utworzone w teście obciążeniowym.',
      },
    ]);
  else if (r < 0.4) steps.push(['task_update', 'PATCH', `/tasks/${key}`, { status: pick(STATUSES) }]);
  else if (r < 0.5)
    steps.push(['comment', 'POST', `/tasks/${key}/comments`, { body: `Postęp: ${pick(WORDS)}.` }]);
  return steps;
}

/** Aktualizacja stanu agenta po odpowiedzi (kursor zdarzeń, znane klucze zadań). */
export function observe(state, name, body) {
  if (!body) return;
  if (name === 'events' && body.nextCursor) state.cursor = body.nextCursor;
  if (name === 'tasks_list' && Array.isArray(body.items ?? body)) {
    const items = body.items ?? body;
    if (items.length) state.keys = items.slice(0, 50).map((t) => t.key);
  }
  if (name === 'task_create' && body.key) state.keys.push(body.key);
}
