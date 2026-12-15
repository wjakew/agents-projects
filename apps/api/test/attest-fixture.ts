import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';

/**
 * Atrapa App Attest: własny łańcuch root → pośredni → certyfikat klucza (jak u Apple), z rozszerzeniem
 * nonce i obiektem CBOR. Weryfikator dostaje ten root zamiast Apple App Attestation Root CA.
 */

// --- DER --------------------------------------------------------------------------------------------------
const len = (n: number) =>
  n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]) => der(0x30, ...p);
const int = (n: number) => der(0x02, Buffer.from([n]));
const oid = (s: string) => {
  const [a, b, ...rest] = s.split('.').map(Number);
  const out = [a! * 40 + b!];
  for (const v of rest) {
    const bytes = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) bytes.unshift((x & 0x7f) | 0x80);
    out.push(...bytes);
  }
  return der(0x06, Buffer.from(out));
};
const name = (cn: string) => seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
const time = (d: Date) => der(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`));
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

let serial = 1;
function cert(o: {
  subject: string;
  issuer: string;
  pub: KeyObject;
  signer: KeyObject;
  ca?: boolean;
  nonce?: Buffer;
  notAfter?: Date;
}) {
  const exts: Buffer[] = [];
  if (o.ca)
    exts.push(
      seq(oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), der(0x04, seq(der(0x01, Buffer.from([0xff]))))),
    );
  if (o.nonce) exts.push(seq(oid('1.2.840.113635.100.8.2'), der(0x04, seq(der(0xa1, der(0x04, o.nonce))))));
  const tbs = seq(
    der(0xa0, int(2)),
    int(serial++ % 120),
    ECDSA_SHA256,
    name(o.issuer),
    seq(time(new Date(Date.now() - 86_400_000)), time(o.notAfter ?? new Date(Date.now() + 86_400_000 * 30))),
    name(o.subject),
    o.pub.export({ type: 'spki', format: 'der' }),
    ...(exts.length ? [der(0xa3, seq(...exts))] : []),
  );
  const sig = sign('sha256', tbs, o.signer);
  return seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), sig));
}

// --- CBOR -------------------------------------------------------------------------------------------------
const head = (major: number, n: number) =>
  n < 24
    ? Buffer.from([(major << 5) | n])
    : n < 0x100
      ? Buffer.from([(major << 5) | 24, n])
      : Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
const cbor = (v: unknown): Buffer => {
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  const e = Object.entries(v as object);
  return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
};

const sha256 = (...p: Buffer[]) => p.reduce((h, b) => h.update(b), createHash('sha256')).digest();
const ec = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });

const root = ec();
const inter = ec();
/** Root atrapy (PEM) do APP_ATTEST_ROOT_PEM. */
export const TEST_ATTEST_ROOT = (() => {
  const d = cert({
    subject: 'Test Attest Root',
    issuer: 'Test Attest Root',
    pub: root.publicKey,
    signer: root.privateKey,
    ca: true,
  });
  return `-----BEGIN CERTIFICATE-----\n${d.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`;
})();
const interDer = cert({
  subject: 'Test Attest CA 1',
  issuer: 'Test Attest Root',
  pub: inter.publicKey,
  signer: root.privateKey,
  ca: true,
});

export type AttestOptions = {
  appId: string;
  clientDataHash: Buffer;
  env?: 'production' | 'development';
  counter?: number;
  /** Psucie jednego elementu, żeby sprawdzić odrzucenie. */
  tamper?: 'nonce' | 'keyId' | 'issuer';
  /** Ten sam klucz drugi raz (prawdziwe urządzenie tego nie potrafi). */
  key?: ReturnType<typeof generateKeyPairSync>;
};

/** Poświadczenie jak z DCAppAttestService.attestKey: keyId i obiekt CBOR (base64). */
export function makeAttestation(o: AttestOptions) {
  const key = o.key ?? ec();
  const jwk = key.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
  const keyIdBytes = sha256(point);
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(o.counter ?? 0);
  const aaguid =
    o.env === 'development'
      ? Buffer.from('appattestdevelop')
      : Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]);
  const idLen = Buffer.alloc(2);
  idLen.writeUInt16BE(32);
  const authData = Buffer.concat([
    sha256(Buffer.from(o.appId)),
    Buffer.from([0x40]),
    counter,
    aaguid,
    idLen,
    keyIdBytes,
    cbor({ '1': 2 }),
  ]);
  const nonce = o.tamper === 'nonce' ? sha256(Buffer.from('inne')) : sha256(authData, o.clientDataHash);
  const rogue = ec();
  const leaf = cert({
    subject: keyIdBytes.toString('hex'),
    issuer: 'Test Attest CA 1',
    pub: key.publicKey,
    signer: o.tamper === 'issuer' ? rogue.privateKey : inter.privateKey,
    nonce,
  });
  const attestation = cbor({
    fmt: 'apple-appattest',
    attStmt: { x5c: [leaf, interDer], receipt: Buffer.from('r') },
    authData,
  });
  const keyId = (o.tamper === 'keyId' ? sha256(Buffer.from('x')) : keyIdBytes).toString('base64');
  return { keyId, attestation: attestation.toString('base64'), key };
}
