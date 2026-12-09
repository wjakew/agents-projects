import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

/**
 * Pomiar wydajności (DoD fazy 6: p95 < 200 ms przy 25 agentach). Domyślnie pomijany:
 *   PERF=1 PERF_SECONDS=120 pnpm --filter @ap/api exec vitest run test/perf.test.ts
 * Ten sam scenariusz co scripts/load/agents.k6.js; obciążenie generuje osobny proces Node.
 */
const run = promisify(execFile);
const LOAD = path.resolve(__dirname, '../../../scripts/load');
const PW = 'haslo-testu-wydajnosci-1';
let t: TestApp;
let base: string;

describe.skipIf(!process.env.PERF)('wydajność: 25 agentów', () => {
  beforeAll(async () => {
    // Limity jak na produkcji: scenariusz musi się w nich mieścić.
    t = await startApp({ AGENT_RATE_LIMIT: '120', AGENT_WRITE_RATE_LIMIT: '30', AUTH_RATE_LIMIT: '10' });
    await t.reset();
    await t.app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}`;
    await t.createUser('admin@perf.test', PW, 'admin', 'Admin Perf');
  }, 120_000);
  afterAll(() => t?.close());

  it('p95 < 200 ms i błędy < 1%', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ap-perf-'));
    const keys = path.join(dir, 'keys.json');
    const env = {
      ...process.env,
      BASE_URL: base,
      KEYS_FILE: keys,
      ADMIN_EMAIL: 'admin@perf.test',
      ADMIN_PASSWORD: PW,
    };
    await run('node', [path.join(LOAD, 'seed.mjs')], { env: { ...env, TASKS: '500' } });
    // Historia jak po kilku miesiącach pracy: 300 tys. zdarzeń w dzienniku (feed, wyszukiwanie, aktywność).
    await t.db.execute(sql`
      insert into events (type, actor_id, object_type, object_id, data, at)
      select 'task.updated', (select id from principals limit 1), 'task', gen_random_uuid()::text,
        jsonb_build_object('key', 'OLD-' || g, 'title', 'Zadanie archiwalne ' || g), now() - (g || ' seconds')::interval
      from generate_series(1, 300000) g`);
    await t.db.execute(sql`update dispatch_state set last_seq = (select max(seq) from events)`);
    await t.db.execute(sql`analyze`);

    const { stdout } = await run('node', [path.join(LOAD, 'run.mjs')], {
      env: { ...env, DURATION: process.env.PERF_SECONDS ?? '120' },
      maxBuffer: 10 * 1024 * 1024,
    });
    writeFileSync(path.join(dir, 'result.json'), stdout);
    const r = JSON.parse(stdout) as { p95: number; errorRate: number; errors: Record<string, unknown> };
    console.log(stdout);
    expect(r.errors).toEqual({});
    expect(r.errorRate).toBeLessThan(1);
    expect(r.p95).toBeLessThan(200);
  }, 1_800_000);
});
