import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

/**
 * TOTP wg RFC 6238 (HMAC-SHA1, 30 s, 6 cyfr), zgodny z Google Authenticator, 1Password, Authy itd.
 * Bez zewnętrznej biblioteki: algorytm to kilkanaście linii na node:crypto.
 */
export const TOTP_PERIOD_S = 30;
const DIGITS = 6;
/** Tolerancja zegara: kod z poprzedniego i następnego okna 30 s też przechodzi. */
const WINDOW = 1;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Nieprawidłowy znak base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Nowy sekret: 160 bitów (długość klucza HMAC-SHA1 zalecana w RFC 4226). */
export const newTotpSecret = () => base32Encode(randomBytes(20));

export const timeStep = (now = Date.now()) => Math.floor(now / 1000 / TOTP_PERIOD_S);

/** Kod dla danego kroku czasu (HOTP z dynamicznym obcięciem). */
export function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 15;
  const bin = (h.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return String(bin).padStart(DIGITS, '0');
}

/**
 * Sprawdza kod w oknie ±1 kroku. Zwraca krok, do którego pasuje, albo null.
 * Kroki nie późniejsze niż lastStep są odrzucane (ten sam kod nie działa dwa razy).
 */
export function verifyTotp(
  secret: string,
  code: string,
  lastStep: number | null,
  now = Date.now(),
): number | null {
  const current = timeStep(now);
  const given = Buffer.from(code);
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const step = current + d;
    if (lastStep !== null && step <= lastStep) continue;
    const expected = Buffer.from(totpAt(secret, step));
    if (expected.length === given.length && timingSafeEqual(expected, given)) return step;
  }
  return null;
}

/** Adres do kodu QR: aplikacja pokaże wydawcę i e-mail konta. */
export function otpauthUri(secret: string, email: string, issuer = 'Agents Project'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const q = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: '30' });
  return `otpauth://totp/${label}?${q}`;
}

// ---------- Szyfrowanie sekretu w bazie ----------

const keyFrom = (pepper: string) => Buffer.from(hkdfSync('sha256', pepper, 'ap-totp', 'totp-secret-v1', 32));

/** AES-256-GCM z kluczem wyprowadzonym z API_KEY_PEPPER. Format: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptTotpSecret(pepper: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyFrom(pepper), iv);
  const ct = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    c.getAuthTag().toString('base64url'),
    ct.toString('base64url'),
  ].join('.');
}

export function decryptTotpSecret(pepper: string, enc: string): string {
  const [v, iv, tag, ct] = enc.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Nieznany format sekretu TOTP');
  const d = createDecipheriv('aes-256-gcm', keyFrom(pepper), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

// ---------- Kody zapasowe ----------

export const RECOVERY_CODE_COUNT = 10;
const RC_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** 10 znaków z 32 (50 bitów), pokazywane jako „abcde-fgh23”. */
export function newRecoveryCodes(n = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: n }, () => {
    const s = Array.from({ length: 10 }, () => RC_ALPHABET[randomInt(32)]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

/** HMAC z pieprzem: wyciek samej bazy nie pozwala odgadnąć kodów offline. */
export const hashRecoveryCode = (pepper: string, code: string) =>
  createHmac('sha256', pepper)
    .update(`recovery:${code.replace(/[\s-]/g, '').toLowerCase()}`)
    .digest('hex');

/** Hasło tymczasowe od administratora: 16 znaków bez mylących (0/O, 1/l/I), w grupach po 4. */
export function newTemporaryPassword(): string {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const s = Array.from({ length: 16 }, () => a[randomInt(a.length)]).join('');
  return s.match(/.{4}/g)!.join('-');
}
