import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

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
