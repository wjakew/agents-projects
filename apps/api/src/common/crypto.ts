import { createHash, randomBytes } from 'node:crypto';

/** Losowy token do linków i ciasteczek: 256 bitów, base64url. */
export const newToken = () => randomBytes(32).toString('base64url');
/** W bazie trzymamy tylko skrót tokenu. Wyciek bazy nie daje działających sesji ani zaproszeń. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
