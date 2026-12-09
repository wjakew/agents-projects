import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WebhookPayload } from '@ap/shared';

export interface Received {
  at: number;
  headers: Record<string, string | string[] | undefined>;
  raw: string;
  body: WebhookPayload;
}

/** Odbiornik webhooków na localhost: zapisuje żądania, kolejne odpowiedzi bierze z `statuses`. */
export async function startReceiver() {
  const received: Received[] = [];
  const statuses: number[] = [];
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      received.push({ at: Date.now(), headers: req.headers, raw, body: JSON.parse(raw) });
      res.writeHead(statuses.shift() ?? 200).end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    statuses,
    async waitFor(pred: (r: Received) => boolean, timeout = 5000): Promise<Received> {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const hit = received.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(
        `Webhook nie dotarł w ${timeout} ms (odebrano: ${received.map((r) => r.body.type).join(', ')})`,
      );
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** Weryfikacja podpisu tak, jak powinien robić to odbiorca (dokumentacja dla Hermesa). */
export function verifySignature(secret: string, header: string, raw: string, toleranceSec = 300): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec || !parts.v1) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest();
  const got = Buffer.from(parts.v1, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(
  fn: () => Promise<T | undefined | null | false>,
  timeout = 5000,
  label = 'warunek',
): Promise<T> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(25);
  }
  throw new Error(`Nie spełniono: ${label} w ${timeout} ms`);
}
