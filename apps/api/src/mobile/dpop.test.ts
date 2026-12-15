import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { accessTokenHash, DpopError, jwkThumbprint, verifyDpopProof } from './dpop';

const HTU = 'https://projekty.firma.pl/api/v1/mobile/auth/refresh';

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { kty, crv, x, y } = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  return { privateKey, jwk: { kty: kty!, crv: crv!, x: x!, y: y! } };
}

function proof(
  k: ReturnType<typeof keyPair>,
  claims: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
): string {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = enc({ typ: 'dpop+jwt', alg: 'ES256', jwk: k.jwk, ...header });
  const p = enc({ jti: randomUUID(), iat: Math.floor(Date.now() / 1000), htm: 'POST', htu: HTU, ...claims });
  const s = sign('sha256', Buffer.from(`${h}.${p}`), { key: k.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${s.toString('base64url')}`;
}

describe('DPoP', () => {
  const k = keyPair();

  it('przyjmuje poprawny dowód i zwraca odcisk klucza', () => {
    const r = verifyDpopProof(proof(k), { method: 'POST', htu: HTU });
    expect(r.jkt).toBe(jwkThumbprint(k.jwk as never));
    expect(r.jkt).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('htu porównuje bez zapytania i wielkości liter hosta', () => {
    expect(() =>
      verifyDpopProof(proof(k, { htu: 'https://PROJEKTY.firma.pl/api/v1/mobile/auth/refresh?x=1' }), {
        method: 'post',
        htu: HTU,
      }),
    ).not.toThrow();
  });

  it('odrzuca zmieniony podpis, inną metodę, adres i stary iat', () => {
    const good = proof(k);
    const bad = `${good.slice(0, -4)}AAAA`;
    expect(() => verifyDpopProof(bad, { method: 'POST', htu: HTU })).toThrow(DpopError);
    expect(() => verifyDpopProof(good, { method: 'GET', htu: HTU })).toThrow('innej metody');
    expect(() => verifyDpopProof(good, { method: 'POST', htu: `${HTU}x` })).toThrow('innego adresu');
    const old = proof(k, { iat: Math.floor(Date.now() / 1000) - 600 });
    expect(() => verifyDpopProof(old, { method: 'POST', htu: HTU })).toThrow('przeterminowany');
  });

  it('dowód podpisany innym kluczem niż w nagłówku nie przechodzi', () => {
    const other = keyPair();
    const p = proof({ ...k, privateKey: other.privateKey });
    expect(() => verifyDpopProof(p, { method: 'POST', htu: HTU })).toThrow('podpis');
  });

  it('z access tokenem wymaga zgodnego ath', () => {
    const token = 'ap_mat_abc';
    expect(() =>
      verifyDpopProof(proof(k, { ath: accessTokenHash(token) }), {
        method: 'POST',
        htu: HTU,
        accessToken: token,
      }),
    ).not.toThrow();
    expect(() => verifyDpopProof(proof(k), { method: 'POST', htu: HTU, accessToken: token })).toThrow(
      'tokenu',
    );
  });

  it('odrzuca inny algorytm, brak dowodu i śmieci', () => {
    expect(() => verifyDpopProof(proof(k, {}, { alg: 'none' }), { method: 'POST', htu: HTU })).toThrow(
      'ES256',
    );
    expect(() => verifyDpopProof(undefined, { method: 'POST', htu: HTU })).toThrow('Brak');
    expect(() => verifyDpopProof('a.b', { method: 'POST', htu: HTU })).toThrow(DpopError);
  });
});
