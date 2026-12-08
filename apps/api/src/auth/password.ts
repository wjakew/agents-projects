import { hash, verify } from '@node-rs/argon2';

// Argon2id, parametry minimalne wg OWASP: 19 MiB, 2 iteracje.
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (pw: string) => hash(pw, OPTS);

let dummy: Promise<string> | undefined;
/** Weryfikacja hasła. Bez hasha (brak konta) liczymy hash atrapy, żeby czas odpowiedzi nie zdradzał, czy konto istnieje. */
export async function verifyPassword(stored: string | null | undefined, pw: string): Promise<boolean> {
  if (!stored) {
    dummy ??= hashPassword('dummy-password-for-timing');
    await verify(await dummy, pw).catch(() => false);
    return false;
  }
  return verify(stored, pw).catch(() => false);
}
