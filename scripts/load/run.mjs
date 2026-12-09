/**
 * Runner Node z tym samym scenariuszem co agents.k6.js (gdy k6 nie jest dostępne).
 * Wynik: JSON z p50/p95/p99 dla każdego kroku i łącznie, liczbą żądań i błędów.
 *
 *   BASE_URL=… KEYS_FILE=keys.json DURATION=600 node scripts/load/run.mjs
 */
import { readFileSync } from 'node:fs';
import { iteration, observe, THINK_MS } from './scenario.mjs';

const BASE = `${process.env.BASE_URL ?? 'http://localhost:4000'}/api/v1`;
const KEYS = JSON.parse(
  readFileSync(process.env.KEYS_FILE ?? new URL('./keys.json', import.meta.url), 'utf8'),
);
const AGENTS = Number(process.env.AGENTS ?? 25);
const DURATION_MS = Number(process.env.DURATION ?? 60) * 1000;

const samples = new Map();
const errors = new Map();
const add = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));

async function agent(i) {
  const key = KEYS[i % KEYS.length];
  const state = { cursor: 0, keys: [] };
  const end = Date.now() + DURATION_MS;
  // Rozłożenie startów, żeby agenci nie biegli w jednym rytmie.
  await new Promise((r) => setTimeout(r, Math.random() * THINK_MS));
  while (Date.now() < end) {
    for (const [name, method, path, body] of iteration(state)) {
      const t0 = performance.now();
      try {
        const res = await fetch(`${BASE}${path}`, {
          method,
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        add(samples, name, performance.now() - t0);
        if (res.status >= 300) add(errors, `${name} ${res.status}`, text.slice(0, 120));
        else observe(state, name, text ? JSON.parse(text) : null);
      } catch (e) {
        add(errors, `${name} ${e.code ?? e.message}`, '');
      }
    }
    await new Promise((r) => setTimeout(r, THINK_MS));
  }
}

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length
    ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 10) / 10
    : null;
};
const started = Date.now();
await Promise.all(Array.from({ length: AGENTS }, (_, i) => agent(i)));
const all = [...samples.values()].flat();
const errCount = [...errors.values()].reduce((n, l) => n + l.length, 0);
const result = {
  agents: AGENTS,
  seconds: Math.round((Date.now() - started) / 1000),
  requests: all.length,
  rps: Math.round((all.length / ((Date.now() - started) / 1000)) * 10) / 10,
  errorRate: all.length ? Math.round((errCount / all.length) * 10000) / 100 : 0,
  p50: pct(all, 50),
  p95: pct(all, 95),
  p99: pct(all, 99),
  steps: Object.fromEntries(
    [...samples].map(([k, v]) => [k, { n: v.length, p50: pct(v, 50), p95: pct(v, 95), p99: pct(v, 99) }]),
  ),
  errors: Object.fromEntries([...errors].map(([k, v]) => [k, { n: v.length, sample: v[0] }])),
};
console.log(JSON.stringify(result, null, 2));
