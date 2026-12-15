import { createHash, timingSafeEqual, X509Certificate } from 'node:crypto';

/**
 * Weryfikacja poświadczenia App Attest (DCAppAttestService.attestKey) według dokumentacji Apple
 * „Validating apps that connect to your server”. Bez zależności: minimalny CBOR i DER.
 */

/** Apple App Attestation Root CA (ważny do 2045-03-15), SHA-256: 1C:B9:82:3B:…:C9:32. */
export const APPLE_APP_ATTEST_ROOT = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;

/** OID 1.2.840.113635.100.8.2: rozszerzenie z nonce w certyfikacie klucza. */
const NONCE_OID = Buffer.from('2a864886f763640802', 'hex');
const AAGUID_PRODUCTION = Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]);
const AAGUID_DEVELOPMENT = Buffer.from('appattestdevelop');

export class AttestError extends Error {}

export type AttestResult = { env: 'production' | 'development'; keyId: string; publicKeyPem: string };

const sha256 = (...parts: Buffer[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** clientDataHash, który aplikacja podaje do attestKey: wiąże poświadczenie z wyzwaniem i kluczem DPoP. */
export const attestClientDataHash = (challenge: string, jkt: string) =>
  sha256(Buffer.from(`${challenge}.${jkt}`));

export function verifyAttestation(input: {
  attestation: string;
  keyId: string;
  clientDataHash: Buffer;
  appId: string;
  rootPem?: string;
  now?: Date;
}): AttestResult {
  const keyIdBytes = Buffer.from(input.keyId, 'base64');
  if (keyIdBytes.length !== 32) throw new AttestError('Nieprawidłowy identyfikator klucza');
  let obj: unknown;
  try {
    obj = decodeCbor(Buffer.from(input.attestation, 'base64'));
  } catch {
    throw new AttestError('Poświadczenie nie jest poprawnym obiektem CBOR');
  }
  const o = obj as { fmt?: unknown; attStmt?: { x5c?: unknown }; authData?: unknown };
  if (o?.fmt !== 'apple-appattest') throw new AttestError('Nieznany format poświadczenia');
  const x5c = o.attStmt?.x5c;
  const authData = o.authData;
  if (!Array.isArray(x5c) || x5c.length < 2 || !x5c.every(Buffer.isBuffer) || !Buffer.isBuffer(authData))
    throw new AttestError('Niepełne poświadczenie');

  // 1. Łańcuch certyfikatów do Apple App Attestation Root CA.
  const now = input.now ?? new Date();
  let cred: X509Certificate;
  let inter: X509Certificate;
  try {
    cred = new X509Certificate(x5c[0] as Buffer);
    inter = new X509Certificate(x5c[1] as Buffer);
  } catch {
    throw new AttestError('Nieczytelny certyfikat w poświadczeniu');
  }
  const root = new X509Certificate(input.rootPem ?? APPLE_APP_ATTEST_ROOT);
  const valid = (c: X509Certificate) =>
    Date.parse(c.validFrom) <= now.getTime() && now.getTime() <= Date.parse(c.validTo);
  if (
    !inter.ca ||
    !inter.checkIssued(root) ||
    !inter.verify(root.publicKey) ||
    !cred.checkIssued(inter) ||
    !cred.verify(inter.publicKey) ||
    !valid(inter) ||
    !valid(cred)
  )
    throw new AttestError('Certyfikat poświadczenia nie pochodzi od Apple');

  // 2–4. nonce = SHA-256(authData ‖ clientDataHash) musi być w rozszerzeniu certyfikatu klucza.
  const nonce = certNonce(cred.raw);
  if (!nonce || !same(nonce, sha256(authData, input.clientDataHash)))
    throw new AttestError('Poświadczenie nie dotyczy tego wyzwania');

  // 5. keyId = SHA-256 klucza publicznego (punkt nieskompresowany).
  const jwk = cred.publicKey.export({ format: 'jwk' }) as { crv?: string; x?: string; y?: string };
  if (jwk.crv !== 'P-256' || !jwk.x || !jwk.y) throw new AttestError('Klucz poświadczenia musi być P-256');
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
  if (!same(sha256(point), keyIdBytes))
    throw new AttestError('Identyfikator klucza nie pasuje do poświadczenia');

  // 6–9. authData: identyfikator aplikacji, licznik 0, środowisko, identyfikator poświadczenia.
  if (authData.length < 55) throw new AttestError('Niepełne dane uwierzytelniające');
  if (!same(authData.subarray(0, 32), sha256(Buffer.from(input.appId))))
    throw new AttestError('Poświadczenie wystawiono dla innej aplikacji');
  if (authData.readUInt32BE(33) !== 0) throw new AttestError('Klucz App Attest był już używany');
  const aaguid = authData.subarray(37, 53);
  const env = same(aaguid, AAGUID_PRODUCTION)
    ? 'production'
    : same(aaguid, AAGUID_DEVELOPMENT)
      ? 'development'
      : null;
  if (!env) throw new AttestError('Nieznane środowisko App Attest');
  const idLen = authData.readUInt16BE(53);
  if (!same(authData.subarray(55, 55 + idLen), keyIdBytes))
    throw new AttestError('Identyfikator poświadczenia nie pasuje do klucza');

  return {
    env,
    keyId: input.keyId,
    publicKeyPem: cred.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
  };
}

// ---------------------------------------------------------------------------------------------------------
// DER: Certificate → tbsCertificate → [3] extensions → Extension(OID 1.2.840.113635.100.8.2)
// → OCTET STRING → SEQUENCE { [1] { OCTET STRING nonce } }

type Tlv = { tag: number; start: number; end: number; next: number };

function tlv(b: Buffer, off: number): Tlv {
  if (off + 2 > b.length) throw new Error('DER: koniec danych');
  const tag = b[off]!;
  let len = b[off + 1]!;
  let start = off + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4) throw new Error('DER: długość');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[start + i]!;
    start += n;
  }
  const end = start + len;
  if (end > b.length) throw new Error('DER: długość');
  return { tag, start, end, next: end };
}

function children(b: Buffer, t: Tlv): Tlv[] {
  const out: Tlv[] = [];
  for (let off = t.start; off < t.end; ) {
    const c = tlv(b, off);
    out.push(c);
    off = c.next;
  }
  return out;
}

export function certNonce(der: Buffer): Buffer | null {
  try {
    const cert = tlv(der, 0);
    const tbs = children(der, cert)[0]!;
    const ext = children(der, tbs).find((c) => c.tag === 0xa3);
    if (!ext) return null;
    for (const e of children(der, children(der, ext)[0]!)) {
      const [oid, ...rest] = children(der, e);
      if (oid?.tag !== 0x06 || !der.subarray(oid.start, oid.end).equals(NONCE_OID)) continue;
      const value = rest.find((r) => r.tag === 0x04);
      if (!value) return null;
      const seq = tlv(der, value.start);
      const tagged = children(der, seq).find((c) => c.tag === 0xa1);
      if (!tagged) return null;
      const octet = tlv(der, tagged.start);
      return octet.tag === 0x04 ? der.subarray(octet.start, octet.end) : null;
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// CBOR (RFC 8949): tylko to, czego używa App Attest — liczby, bajty, tekst, tablice, mapy; bez długości nieokreślonej.

export function decodeCbor(buf: Buffer): unknown {
  let off = 0;
  const arg = (info: number): number => {
    if (info < 24) return info;
    const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
    if (!size || off + size > buf.length) throw new Error('CBOR: argument');
    let v = 0;
    for (let i = 0; i < size; i++) v = v * 256 + buf[off + i]!;
    off += size;
    if (!Number.isSafeInteger(v)) throw new Error('CBOR: liczba');
    return v;
  };
  const take = (n: number) => {
    if (off + n > buf.length) throw new Error('CBOR: koniec danych');
    const s = buf.subarray(off, off + n);
    off += n;
    return s;
  };
  const item = (depth: number): unknown => {
    if (depth > 16 || off >= buf.length) throw new Error('CBOR: struktura');
    const b = buf[off++]!;
    const major = b >> 5;
    const n = arg(b & 0x1f);
    switch (major) {
      case 0:
        return n;
      case 1:
        return -1 - n;
      case 2:
        return Buffer.from(take(n));
      case 3:
        return take(n).toString('utf8');
      case 4:
        return Array.from({ length: n }, () => item(depth + 1));
      case 5: {
        const m: Record<string, unknown> = Object.create(null);
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1);
          m[String(k)] = item(depth + 1);
        }
        return m;
      }
      default:
        throw new Error('CBOR: nieobsługiwany typ');
    }
  };
  const v = item(0);
  if (off !== buf.length) throw new Error('CBOR: nadmiarowe dane');
  return v;
}
