/**
 * Test obciążeniowy k6: 25 agentów równolegle, każdy z własnym kluczem API.
 *
 *   node scripts/load/seed.mjs                         # projekt LOAD, zadania i 25 kluczy -> keys.json
 *   k6 run -e BASE_URL=https://staging.example.com scripts/load/agents.k6.js
 *
 * Próg zaliczenia (DoD fazy 6): p95 czasu odpowiedzi API < 200 ms, błędy < 1%.
 */
import { check, sleep } from 'k6';
import http from 'k6/http';
import { iteration, observe, THINK_MS } from './scenario.mjs';

const BASE = `${__ENV.BASE_URL ?? 'http://localhost:4000'}/api/v1`;
const KEYS = JSON.parse(open(__ENV.KEYS_FILE ?? './keys.json'));
const AGENTS = Number(__ENV.AGENTS ?? 25);

export const options = {
  scenarios: {
    agents: {
      executor: 'constant-vus',
      vus: AGENTS,
      duration: __ENV.DURATION ?? '10m',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<200'],
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:task_create}': ['p(95)<300'],
  },
};

// Każdy VU k6 ma własne środowisko JS, więc stan modułu to stan jednego agenta.
const state = { cursor: 0, keys: [] };

export default function () {
  const key = KEYS[(__VU - 1) % KEYS.length];
  for (const [name, method, path, body] of iteration(state)) {
    const res = http.request(method, `${BASE}${path}`, body ? JSON.stringify(body) : null, {
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      tags: { name },
    });
    check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
    if (res.status < 300 && res.body) observe(state, name, res.json());
  }
  sleep(THINK_MS / 1000);
}
