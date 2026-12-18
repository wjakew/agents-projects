import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApnsClient, parseP8, providerToken } from './apns';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const P8 = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const CREDS = { keyP8: P8, keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'pl.firma.agents' };
const TOKEN = 'a'.repeat(64);

type Seen = { headers: http2.IncomingHttpHeaders; body: string };
let server: http2.Http2Server;
let origin: string;
const seen: Seen[] = [];
/** Odpowiedź atrapy dla kolejnego żądania. */
let reply: { status: number; reason?: string } = { status: 200 };

beforeAll(async () => {
  server = http2.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d: string) => {
      body += d;
    });
    req.on('end', () => {
      seen.push({ headers: req.headers, body });
      res.writeHead(reply.status, { 'apns-id': String(req.headers['apns-id'] ?? 'gen-id') });
      res.end(reply.reason ? JSON.stringify({ reason: reply.reason }) : '');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('APNs', () => {
  it('token dostawcy: ES256 z kid i iss, weryfikowalny kluczem publicznym', () => {
    const jwt = providerToken(CREDS);
    const [h, p, s] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({ iss: 'TEAM123456' });
    const pub = createPublicKey(privateKey);
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: pub, dsaEncoding: 'ieee-p1363' },
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
  });

  it('odrzuca klucz, który nie jest EC P-256', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'pem',
      type: 'pkcs8',
    });
    expect(() => parseP8(rsa.toString())).toThrow('P-256');
    expect(() => parseP8('-----BEGIN PRIVATE KEY-----\nxx\n-----END PRIVATE KEY-----')).toThrow('.p8');
  });

  it('wysyła żądanie HTTP/2 z nagłówkami APNs i treścią', async () => {
    const c = new ApnsClient(origin);
    reply = { status: 200 };
    const id = '0192a2b4-0000-7000-8000-000000000001';
    const r = await c.send(CREDS, {
      token: TOKEN,
      environment: 'production',
      payload: { aps: { alert: { title: 'x' } } },
      apnsId: id,
      collapseId: 'n1',
    });
    expect(r).toEqual({ ok: true, apnsId: id });
    const last = seen.at(-1)!;
    expect(last.headers[':path']).toBe(`/3/device/${TOKEN}`);
    expect(last.headers['apns-topic']).toBe('pl.firma.agents');
    expect(last.headers['apns-push-type']).toBe('alert');
    expect(last.headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.parse(last.body)).toEqual({ aps: { alert: { title: 'x' } } });
    // Token dostawcy jest używany ponownie (Apple odrzuca zbyt częste odświeżanie).
    await c.send(CREDS, { token: TOKEN, environment: 'production', payload: {} });
    expect(seen.at(-1)!.headers.authorization).toBe(last.headers.authorization);
    c.close();
  });

  it('klasyfikuje błędy: nieważny token, zły klucz, limit', async () => {
    const c = new ApnsClient(origin);
    reply = { status: 410, reason: 'Unregistered' };
    expect(await c.send(CREDS, { token: TOKEN, environment: 'sandbox', payload: {} })).toMatchObject({
      ok: false,
      dropToken: true,
      retryable: false,
    });
    reply = { status: 403, reason: 'InvalidProviderToken' };
    expect(await c.send(CREDS, { token: TOKEN, environment: 'sandbox', payload: {} })).toMatchObject({
      ok: false,
      credentialError: true,
      reason: 'InvalidProviderToken',
    });
    reply = { status: 429, reason: 'TooManyRequests' };
    expect(await c.send(CREDS, { token: TOKEN, environment: 'sandbox', payload: {} })).toMatchObject({
      ok: false,
      retryable: true,
    });
    c.close();
  });

  it('brak połączenia: błąd do ponowienia, bez wyjątku', async () => {
    const c = new ApnsClient('http://127.0.0.1:1');
    const r = await c.send(CREDS, { token: TOKEN, environment: 'production', payload: {} });
    expect(r).toMatchObject({ ok: false, retryable: true });
    c.close();
  });
});
