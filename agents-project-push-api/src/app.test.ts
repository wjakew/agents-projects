import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApnsClient } from './apns';
import { buildApp } from './app';
import { ClientRegistry, hashKey, newKey, parseClients, tokenTag } from './clients';
import { loadConfig } from './config';

const PEPPER = 'p'.repeat(40);
const P8 = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString();
const CREDS = {
  keyP8: P8,
  keyId: 'ABC123DEFG',
  teamId: 'TEAM123456',
  bundleId: 'pl.pakumi.agents-project-ios',
};
const KEY = newKey();
const OFF_KEY = newKey();
const TOKEN = 'a1'.repeat(32);
const client = (id: string, key: string, extra: object = {}) => ({
  id,
  name: `Instancja ${id}`,
  keyHash: hashKey(PEPPER, key),
  enabled: true,
  ratePerMinute: 600,
  ...extra,
});

/** Atrapa APNs: odpowiada według tokenu urządzenia. */
const seen: { headers: http2.IncomingHttpHeaders; body: string }[] = [];
const replies = new Map<string, { status: number; reason: string }>();
let apnsServer: http2.Http2Server;
let apns: ApnsClient;
let app: FastifyInstance;
let clients: ClientRegistry;

beforeAll(async () => {
  apnsServer = http2.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d: string) => {
      body += d;
    });
    req.on('end', () => {
      seen.push({ headers: req.headers, body });
      const r = replies.get(String(req.headers[':path']).split('/').pop()!);
      res.writeHead(r?.status ?? 200, { 'apns-id': String(req.headers['apns-id'] ?? 'gen-id') });
      res.end(r ? JSON.stringify({ reason: r.reason }) : '');
    });
  });
  await new Promise<void>((r) => apnsServer.listen(0, '127.0.0.1', r));
  apns = new ApnsClient(`http://127.0.0.1:${(apnsServer.address() as AddressInfo).port}`);
});
afterAll(async () => {
  apns.close();
  await new Promise<void>((r) => apnsServer.close(() => r()));
});
beforeEach(async () => {
  seen.length = 0;
  replies.clear();
  clients = new ClientRegistry(PEPPER, undefined, [
    client('a', KEY),
    client('off', OFF_KEY, { enabled: false }),
  ]);
  app = buildApp({ apns, creds: CREDS, clients });
  await app.ready();
});

const push = (body: object, key = KEY) =>
  app.inject({ method: 'POST', url: '/v1/push', headers: { authorization: `Bearer ${key}` }, payload: body });
const MSG = { token: TOKEN, environment: 'sandbox', payload: { aps: { alert: { title: 'x' } } } };

describe('uwierzytelnienie', () => {
  it('health bez klucza; whoami tylko z ważnym, włączonym kluczem', async () => {
    expect((await app.inject('/v1/health')).json()).toEqual({ ok: true });
    const who = await app.inject({ url: '/v1/whoami', headers: { authorization: `Bearer ${KEY}` } });
    expect(who.json()).toEqual({ client: 'Instancja a', bundleId: CREDS.bundleId });
    for (const h of [undefined, `Bearer ${newKey()}`, `Bearer ${OFF_KEY}`, KEY, 'Bearer ap_rly_x']) {
      const r = await app.inject({ url: '/v1/whoami', headers: h ? { authorization: h } : {} });
      expect(r.statusCode).toBe(401);
      expect(r.headers['content-type']).toContain('application/problem+json');
    }
    expect((await push(MSG, OFF_KEY)).statusCode).toBe(401);
    expect(seen).toHaveLength(0);
  });
});

describe('wysyłka', () => {
  it('przekazuje do APNs z topic przekaźnika i zwraca ApnsResult', async () => {
    const id = '0192a2b4-0000-7000-8000-000000000001';
    const r = await push({ ...MSG, apnsId: id, collapseId: 'n1', expiration: 123, bundleId: 'pl.obca.app' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, apnsId: id });
    expect(seen[0]!.headers['apns-topic']).toBe(CREDS.bundleId);
    expect(seen[0]!.headers['apns-collapse-id']).toBe('n1');
    expect(seen[0]!.headers['apns-expiration']).toBe('123');
    expect(JSON.parse(seen[0]!.body)).toEqual(MSG.payload);
  });

  it('klasyfikacja wyników Apple: nieważny token, zły klucz, limit', async () => {
    const cases: [string, { status: number; reason: string }, object][] = [
      ['b1', { status: 410, reason: 'Unregistered' }, { dropToken: true, retryable: false }],
      ['b2', { status: 403, reason: 'InvalidProviderToken' }, { credentialError: true }],
      ['b3', { status: 429, reason: 'TooManyRequests' }, { retryable: true }],
    ];
    for (const [t, reply, expected] of cases) {
      const token = t.repeat(32);
      replies.set(token, reply);
      const r = await push({ ...MSG, token });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ ok: false, status: reply.status, reason: reply.reason, ...expected });
    }
  });

  it('odrzuca złe dane: token, środowisko, za duża treść', async () => {
    for (const body of [
      { ...MSG, token: 'xyz' },
      { ...MSG, environment: 'staging' },
      { ...MSG, payload: { aps: {}, pad: 'x'.repeat(5000) } },
      { ...MSG, apnsId: 'nie-uuid' },
    ]) {
      const r = await push(body);
      expect(r.statusCode).toBe(400);
      expect(r.json().title).toBe('Nieprawidłowe żądanie');
    }
    expect(seen).toHaveLength(0);
  });

  it('limit na klienta: 429 z retry-after', async () => {
    clients = new ClientRegistry(PEPPER, undefined, [client('a', KEY, { ratePerMinute: 2 })]);
    app = buildApp({ apns, creds: CREDS, clients });
    expect((await push(MSG)).statusCode).toBe(200);
    expect((await push(MSG)).statusCode).toBe(200);
    const r = await push(MSG);
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBe('60');
    expect(seen).toHaveLength(2);
  });
});

describe('klienci i konfiguracja', () => {
  it('plik klientów: walidacja, powtórzone id, przeładowanie', () => {
    expect(() => parseClients('nie json')).toThrow('JSON');
    expect(() => parseClients(JSON.stringify([{ id: 'a', name: 'A', keyHash: 'x' }]))).toThrow('keyHash');
    expect(() => parseClients(JSON.stringify([client('a', KEY), client('a', OFF_KEY)]))).toThrow(
      'powtórzone',
    );
    const dir = mkdtempSync(path.join(tmpdir(), 'relay-'));
    const file = path.join(dir, 'clients.json');
    writeFileSync(file, JSON.stringify([client('a', KEY)]));
    const reg = new ClientRegistry(PEPPER, file);
    expect(reg.authenticate(KEY)?.id).toBe('a');
    writeFileSync(file, JSON.stringify([client('a', KEY, { enabled: false })]));
    expect(reg.reload()).toBe(1);
    expect(reg.authenticate(KEY)).toBeNull();
    writeFileSync(file, '{');
    expect(() => reg.reload()).toThrow();
    expect(reg.size).toBe(1);
  });

  it('klucz ma prefiks i 240 bitów; skrót tokenu nie zdradza tokenu', () => {
    expect(KEY).toMatch(/^ap_rly_[A-Za-z0-9_-]{40}$/);
    expect(tokenTag(TOKEN)).toHaveLength(12);
    expect(TOKEN).not.toContain(tokenTag(TOKEN));
  });

  it('konfiguracja: wymagane zmienne, klucz .p8, APNS_ORIGIN zabroniony na produkcji', () => {
    const base = {
      APNS_KEY_P8: P8,
      APNS_KEY_ID: 'ABC123DEFG',
      APNS_TEAM_ID: 'TEAM123456',
      APNS_BUNDLE_ID: 'pl.pakumi.agents-project-ios',
      PUSH_KEY_PEPPER: PEPPER,
      PUSH_CLIENTS_FILE: '/tmp/clients.json',
    };
    expect(loadConfig(base)).toMatchObject({ port: 4100, apns: { bundleId: base.APNS_BUNDLE_ID } });
    expect(() => loadConfig({ ...base, PUSH_KEY_PEPPER: 'krotki' })).toThrow('PUSH_KEY_PEPPER');
    expect(() => loadConfig({ ...base, APNS_KEY_P8: '' })).toThrow('brak klucza');
    expect(() => loadConfig({ ...base, APNS_KEY_P8: 'abc' })).toThrow('.p8');
    expect(() => loadConfig({ ...base, APNS_ORIGIN: 'http://127.0.0.1:1' })).toThrow('APNS_ORIGIN');
    expect(loadConfig({ ...base, NODE_ENV: 'test', APNS_ORIGIN: 'http://127.0.0.1:1' }).apnsOrigin).toBe(
      'http://127.0.0.1:1',
    );
  });
});
