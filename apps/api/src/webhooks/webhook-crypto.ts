import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/** Sekret podpisu: whsec_ + 32 bajty losowe (base64url). */
export function newWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

const keyFrom = (pepper: string) =>
  Buffer.from(hkdfSync('sha256', pepper, 'ap-webhooks', 'webhook-secret-v1', 32));

/** AES-256-GCM z kluczem wyprowadzonym z API_KEY_PEPPER. Format: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSecret(pepper: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyFrom(pepper), iv);
  const ct = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct]
    .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
    .join('.');
}

export function decryptSecret(pepper: string, enc: string): string {
  const [v, iv, tag, ct] = enc.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Nieznany format sekretu webhooka');
  const d = createDecipheriv('aes-256-gcm', keyFrom(pepper), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/**
 * Nagłówek X-AP-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>.
 * Znacznik czasu w podpisie pozwala odbiorcy odrzucać powtórki starszych żądań.
 */
export function signPayload(secret: string, body: string, t = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}
