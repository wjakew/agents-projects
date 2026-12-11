import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  decryptTotpSecret,
  encryptTotpSecret,
  hashRecoveryCode,
  newRecoveryCodes,
  newTemporaryPassword,
  TOTP_PERIOD_S,
  totpAt,
  verifyTotp,
} from './totp';

// Wektor z RFC 6238 (SHA1, sekret ASCII „12345678901234567890”), obcięty do 6 cyfr.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it('base32 w obie strony', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
  });

  it('zgadza się z wektorami testowymi RFC 6238', () => {
    expect(totpAt(RFC_SECRET, Math.floor(59 / TOTP_PERIOD_S))).toBe('287082');
    expect(totpAt(RFC_SECRET, Math.floor(1111111109 / TOTP_PERIOD_S))).toBe('081804');
    expect(totpAt(RFC_SECRET, Math.floor(2000000000 / TOTP_PERIOD_S))).toBe('279037');
  });

  it('przyjmuje kod z sąsiedniego okna i odrzuca powtórkę', () => {
    const now = 1_111_111_109_000;
    const step = Math.floor(now / 1000 / TOTP_PERIOD_S);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + 1), null, now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 2), null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step), step, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '000000', null, now)).toBeNull();
  });

  it('szyfruje sekret (AES-GCM) i wykrywa zły klucz', () => {
    const pepper = 'a'.repeat(32);
    const enc = encryptTotpSecret(pepper, RFC_SECRET);
    expect(enc).not.toContain(RFC_SECRET);
    expect(decryptTotpSecret(pepper, enc)).toBe(RFC_SECRET);
    expect(() => decryptTotpSecret('b'.repeat(32), enc)).toThrow();
  });

  it('kody zapasowe i hasła tymczasowe są unikalne i w ustalonym formacie', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    // Zapis bez myślnika i wielkimi literami daje ten sam skrót.
    const p = 'x'.repeat(32);
    expect(hashRecoveryCode(p, codes[0]!)).toBe(
      hashRecoveryCode(p, codes[0]!.replace('-', '').toUpperCase()),
    );
    expect(newTemporaryPassword()).toMatch(/^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/);
  });
});
