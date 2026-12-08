import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

// Osobna aplikacja z niskimi limitami per klucz.
let t: TestApp;
beforeAll(async () => {
  t = await startApp({ AGENT_RATE_LIMIT: '5', AGENT_WRITE_RATE_LIMIT: '2' });
  await t.reset();
});
afterAll(() => t.close());

describe('limity per klucz API', () => {
  it('ogranicza zapisy i wszystkie żądania osobno dla każdego klucza', async () => {
    await t.createUser('anna@firma.pl', 'bardzo-tajne-haslo-1', 'admin');
    const admin = await t.login('anna@firma.pl', 'bardzo-tajne-haslo-1');
    const create = () =>
      t
        .http()
        .post('/api/v1/agents')
        .set('Cookie', admin)
        .send({ name: 'Hermes', permissions: { tasks: ['create'] }, scope: { mode: 'all' } })
        .expect(201)
        .then((r) => r.body.secret as string);
    const a = await create();
    const b = await create();
    const post = (k: string) =>
      t.http().post('/api/v1/tasks').set('Authorization', `Bearer ${k}`).send({ title: 'x' });
    const get = (k: string) => t.http().get('/api/v1/me').set('Authorization', `Bearer ${k}`);

    expect([(await post(a)).status, (await post(a)).status, (await post(a)).status]).toEqual([201, 201, 429]);
    const limited = await post(a);
    expect(limited.body).toMatchObject({ status: 429, detail: 'Za dużo żądań. Spróbuj ponownie za chwilę.' });
    expect((await post(b)).status).toBe(201);
    const reads = [];
    for (let i = 0; i < 3; i++) reads.push((await get(a)).status);
    expect(reads).toEqual([200, 429, 429]);
    // Człowiek nie jest objęty limitem agentów.
    expect((await t.http().get('/api/v1/me').set('Cookie', admin)).status).toBe(200);
  });
});
