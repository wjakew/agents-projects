import { createHmac, randomBytes } from 'node:crypto';
import type { ApiKeyStatus } from '@ap/shared';

export const KEY_PREFIX = 'ap_live_';
const KEY_RE = /^ap_live_[A-Za-z0-9_-]{40}$/;

/** Nowy klucz: ap_live_ + 240 losowych bitów. Prefiks (12 znaków) zostaje jawny do rozpoznania klucza. */
export function newApiKey(): { secret: string; prefix: string } {
  const secret = `${KEY_PREFIX}${randomBytes(30).toString('base64url')}`;
  return { secret, prefix: secret.slice(0, 12) };
}

export const looksLikeApiKey = (v: string) => KEY_RE.test(v);

/**
 * HMAC-SHA256 z pieprzem spoza bazy: sam zrzut bazy nie wystarczy, żeby sprawdzać klucze offline.
 * Klucz ma 240 bitów entropii, więc wolny hash (Argon2) nie jest potrzebny.
 */
export const hashApiKey = (pepper: string, secret: string) =>
  createHmac('sha256', pepper).update(secret).digest('hex');

export function keyStatus(
  k: { revokedAt: Date | null; expiresAt: Date | null },
  now = new Date(),
): ApiKeyStatus {
  if (k.revokedAt) return 'revoked';
  if (k.expiresAt && k.expiresAt <= now) return 'expired';
  return 'active';
}

export const expiryDate = (days: number | null, from = new Date()) =>
  days === null ? null : new Date(from.getTime() + days * 86_400_000);
