import { createHash, createPublicKey, verify } from 'node:crypto';
import { type DpopJwk, dpopJwkSchema, MOBILE_LIMITS } from '@ap/shared';

/*
 * DPoP (RFC 9449): dowód posiadania klucza urządzenia. Aplikacja trzyma klucz P-256 w Secure Enclave i do
 * żądania dołącza krótki JWT (ES256) podpisany tym kluczem, z metodą, adresem, czasem, losowym jti i skrótem
 * access tokenu. Wykradziony token bez klucza z telefonu jest bezużyteczny.
 */

const b64u = (b: Buffer) => b.toString('base64url');
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest();

/** Odcisk klucza (RFC 7638): SHA-256 z JSON-a wymaganych pól w kolejności alfabetycznej. */
export function jwkThumbprint(jwk: DpopJwk): string {
  return b64u(sha256(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })));
}

/** Wartość `ath` dla access tokenu. */
export const accessTokenHash = (token: string) => b64u(sha256(token));

export class DpopError extends Error {}

export interface DpopProof {
  jkt: string;
  jti: string;
  iat: number;
}

function decodeJson(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new DpopError('Nieczytelny dowód DPoP');
  }
}

/** Adres bez zapytania i fragmentu, z małymi literami w schemacie i hoście (porównanie htu). */
export function normalizeHtu(u: string): string | null {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}${x.pathname}`.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Sprawdza podpis i zawartość dowodu. Nie sprawdza powtórki jti (to robi wywołujący przez Redis) ani
 * zgodności klucza z urządzeniem (wywołujący porównuje zwrócony jkt).
 */
export function verifyDpopProof(
  proof: string | undefined,
  expected: { method: string; htu: string; accessToken?: string; now?: number },
): DpopProof {
  if (!proof) throw new DpopError('Brak dowodu DPoP');
  const parts = proof.split('.');
  if (parts.length !== 3 || proof.length > 4096) throw new DpopError('Nieczytelny dowód DPoP');
  const [h, p, s] = parts as [string, string, string];
  const header = decodeJson(h) as Record<string, unknown>;
  if (header.typ !== 'dpop+jwt' || header.alg !== 'ES256')
    throw new DpopError('Dowód DPoP musi być typu dpop+jwt (ES256)');
  const jwk = dpopJwkSchema.safeParse(header.jwk);
  if (!jwk.success) throw new DpopError('Dowód DPoP ma nieprawidłowy klucz');
  const key = createPublicKey({ key: { ...jwk.data }, format: 'jwk' });
  const sig = Buffer.from(s, 'base64url');
  if (
    sig.length !== 64 ||
    !verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, sig)
  )
    throw new DpopError('Nieprawidłowy podpis dowodu DPoP');

  const claims = decodeJson(p) as Record<string, unknown>;
  const now = expected.now ?? Math.floor(Date.now() / 1000);
  if (typeof claims.jti !== 'string' || claims.jti.length < 16 || claims.jti.length > 128)
    throw new DpopError('Dowód DPoP bez identyfikatora jti');
  if (typeof claims.iat !== 'number' || Math.abs(now - claims.iat) > MOBILE_LIMITS.dpopSkewSec)
    throw new DpopError('Dowód DPoP jest przeterminowany albo zegar telefonu jest rozjechany');
  if (typeof claims.htm !== 'string' || claims.htm.toUpperCase() !== expected.method.toUpperCase())
    throw new DpopError('Dowód DPoP dotyczy innej metody HTTP');
  if (typeof claims.htu !== 'string' || normalizeHtu(claims.htu) !== normalizeHtu(expected.htu))
    throw new DpopError('Dowód DPoP dotyczy innego adresu');
  if (expected.accessToken !== undefined && claims.ath !== accessTokenHash(expected.accessToken))
    throw new DpopError('Dowód DPoP nie pasuje do tokenu');
  return { jkt: jwkThumbprint(jwk.data), jti: claims.jti, iat: claims.iat };
}
