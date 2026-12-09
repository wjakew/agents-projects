import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/** Sieci, do których webhook nie może wysyłać na produkcji (ochrona przed SSRF). */
const BLOCKED = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  BLOCKED.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  BLOCKED.addSubnet(net, bits, 'ipv6');

export class BlockedUrlError extends Error {}

function isBlocked(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  return BLOCKED.check(v4, isIP(v4) === 6 ? 'ipv6' : 'ipv4');
}

/**
 * Adres webhooka musi wskazywać na publiczny serwer: rozwiązujemy nazwę i odrzucamy adresy
 * prywatne, pętlę zwrotną, link-local i multicast. allowPrivate tylko w dev i testach.
 */
export async function assertPublicUrl(raw: string, allowPrivate: boolean): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError('Nieprawidłowy adres URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new BlockedUrlError('Dozwolone są tylko adresy http(s)');
  if (url.username || url.password) throw new BlockedUrlError('Adres nie może zawierać loginu ani hasła');
  if (allowPrivate) return;
  if (url.protocol !== 'https:') throw new BlockedUrlError('Webhook musi używać https://');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new BlockedUrlError(`Nie można rozwiązać nazwy ${host}`);
  if (addrs.some((a) => isBlocked(a.address)))
    throw new BlockedUrlError('Adres wskazuje na sieć prywatną lub lokalną');
}

/**
 * Rozwiązywanie nazw z kontrolą w chwili połączenia: ten sam adres IP jest sprawdzany i użyty
 * do połączenia, więc zmiana rekordu DNS między sprawdzeniem a wysłaniem (DNS rebinding) nic nie da.
 */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return callback(err, '', 0);
    const list = addrs as unknown as LookupAddress[];
    const bad = list.find((a) => isBlocked(a.address));
    if (bad || !list.length)
      return callback(new BlockedUrlError('Adres wskazuje na sieć prywatną lub lokalną'), '', 0);
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    const first = list[0]!;
    callback(null, first.address, first.family);
  });
};

export class WebhookTimeoutError extends Error {
  override name = 'TimeoutError';
}

/**
 * POST webhooka: bez przekierowań, z limitem czasu i (poza dev) blokadą adresów prywatnych
 * sprawdzaną przy łączeniu. Zwraca kod odpowiedzi; treść odpowiedzi jest odrzucana.
 */
export async function postWebhook(
  raw: string,
  body: string,
  headers: Record<string, string>,
  opts: { timeoutMs: number; allowPrivate: boolean },
): Promise<number> {
  await assertPublicUrl(raw, opts.allowPrivate);
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!opts.allowPrivate && isIP(host) && isBlocked(host))
    throw new BlockedUrlError('Adres wskazuje na sieć prywatną lub lokalną');
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise<number>((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) },
        lookup: opts.allowPrivate ? undefined : guardedLookup,
        // Nowe połączenie przy każdej próbie: bez puli, w której mógłby zostać stary adres.
        agent: false,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.setTimeout(opts.timeoutMs, () => req.destroy(new WebhookTimeoutError('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}
