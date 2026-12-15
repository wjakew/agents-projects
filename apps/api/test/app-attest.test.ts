import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APPLE_APP_ATTEST_ROOT,
  AttestError,
  attestClientDataHash,
  decodeCbor,
  verifyAttestation,
} from '../src/mobile/app-attest';
import { makeAttestation, TEST_ATTEST_ROOT } from './attest-fixture';

const APP = 'ABCDE12345.pl.firma.agents';
const hash = attestClientDataHash('wyzwanie', 'jkt');
const verify = (
  a: { keyId: string; attestation: string },
  o: { appId?: string; root?: string; h?: Buffer } = {},
) =>
  verifyAttestation({
    ...a,
    clientDataHash: o.h ?? hash,
    appId: o.appId ?? APP,
    rootPem: o.root ?? TEST_ATTEST_ROOT,
  });

describe('App Attest', () => {
  it('przyjmuje poprawne poświadczenie i rozpoznaje środowisko', () => {
    expect(verify(makeAttestation({ appId: APP, clientDataHash: hash })).env).toBe('production');
    expect(verify(makeAttestation({ appId: APP, clientDataHash: hash, env: 'development' })).env).toBe(
      'development',
    );
  });

  it.each([
    [
      'inne wyzwanie',
      () =>
        verify(makeAttestation({ appId: APP, clientDataHash: hash }), {
          h: attestClientDataHash('x', 'jkt'),
        }),
      'wyzwania',
    ],
    [
      'inna aplikacja',
      () => verify(makeAttestation({ appId: 'ZZZZZ99999.pl.obcy', clientDataHash: hash })),
      'innej aplikacji',
    ],
    [
      'zły nonce',
      () => verify(makeAttestation({ appId: APP, clientDataHash: hash, tamper: 'nonce' })),
      'wyzwania',
    ],
    [
      'cudzy keyId',
      () => verify(makeAttestation({ appId: APP, clientDataHash: hash, tamper: 'keyId' })),
      'Identyfikator klucza',
    ],
    [
      'licznik > 0',
      () => verify(makeAttestation({ appId: APP, clientDataHash: hash, counter: 1 })),
      'używany',
    ],
    [
      'podrobiony certyfikat',
      () => verify(makeAttestation({ appId: APP, clientDataHash: hash, tamper: 'issuer' })),
      'Apple',
    ],
    [
      'prawdziwy root Apple',
      () => verify(makeAttestation({ appId: APP, clientDataHash: hash }), { root: APPLE_APP_ATTEST_ROOT }),
      'Apple',
    ],
    ['śmieci', () => verify({ keyId: Buffer.alloc(32).toString('base64'), attestation: 'AAAA' }), 'CBOR'],
  ])('odrzuca: %s', (_n, run, msg) => {
    expect(run).toThrow(AttestError);
    expect(run).toThrow(msg);
  });

  it('wbudowany root to Apple App Attestation Root CA', () => {
    const c = new X509Certificate(APPLE_APP_ATTEST_ROOT);
    expect(c.subject).toContain('Apple App Attestation Root CA');
    expect(c.fingerprint256).toBe(
      '1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32',
    );
  });

  it('CBOR: odrzuca obcięte i nadmiarowe dane', () => {
    expect(decodeCbor(Buffer.from('a1616101', 'hex'))).toEqual({ a: 1 });
    expect(() => decodeCbor(Buffer.from('a16161', 'hex'))).toThrow();
    expect(() => decodeCbor(Buffer.from('0101', 'hex'))).toThrow();
    expect(() => decodeCbor(Buffer.from('9fff', 'hex'))).toThrow();
  });
});
