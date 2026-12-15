import { randomBytes } from 'node:crypto';
import { type AppKeyStatus, MOBILE_PREFIXES } from '@ap/shared';
import { hashApiKey } from '../agents/keys';

const KEY_RE = /^ap_app_[A-Za-z0-9_-]{40}$/;

/** Nowy klucz aplikacji: ap_app_ + 240 losowych bitów. Prefiks (11 znaków) zostaje jawny do rozpoznania. */
export function newAppKey(): { secret: string; prefix: string } {
  const secret = `${MOBILE_PREFIXES.appKey}${randomBytes(30).toString('base64url')}`;
  return { secret, prefix: secret.slice(0, 11) };
}

export const looksLikeAppKey = (v: string) => KEY_RE.test(v);

/** Ten sam HMAC z pieprzem co klucze agentów (sam zrzut bazy nie wystarczy do sprawdzania kluczy). */
export const hashAppKey = hashApiKey;

export function appKeyStatus(
  k: { revokedAt: Date | null; expiresAt: Date | null; graceUntil: Date | null },
  now = new Date(),
): AppKeyStatus {
  if (k.revokedAt) return 'revoked';
  if (k.expiresAt && k.expiresAt <= now) return 'expired';
  if (k.graceUntil) return k.graceUntil <= now ? 'expired' : 'grace';
  return 'active';
}

/** Klucz przyjmowany przy połączeniu: aktywny albo w okresie przejściowym po rotacji. */
export const appKeyUsable = (s: AppKeyStatus) => s === 'active' || s === 'grace';
