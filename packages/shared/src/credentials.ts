/** Dane logowania wspólne dla przeglądarki i aplikacji mobilnej (bez zależności od index.ts). */
import { z } from 'zod';

export const emailSchema = z
  .string({ error: 'Podaj adres e-mail' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Nieprawidłowy adres e-mail' }));

/**
 * Kod z aplikacji uwierzytelniającej bywa wklejany albo wpisywany w postaci, która wygląda poprawnie,
 * a nie przechodzi walidacji `\d{6}`: „123 456" ze spacją, „123‑456" z myślnikiem nierozdzielającym (U+2011)
 * albo półpauzą, cyfry pełnej szerokości z trybu IME (１２３４５６) czy znak zerowej szerokości doklejony
 * przez autouzupełnianie. NFKC sprowadza cyfry pełnej szerokości i warianty myślników do ASCII, a resztę
 * nie-cyfr odsiewamy; kod i tak jest potem weryfikowany z sekretem TOTP, więc nic nie tracimy na pewności.
 */
export const normalizeTotpCode = (v: string) => v.normalize('NFKC').replace(/\D/g, '');

/** Kod z aplikacji uwierzytelniającej: 6 cyfr (spacje, myślniki i inne separatory ignorowane). */
export const totpCodeSchema = z
  .string({ error: 'Podaj kod z aplikacji' })
  .transform(normalizeTotpCode)
  // Puste pole to nie „zły kod": formularz czyści je po nieudanej próbie, więc bez tego warunku
  // użytkownik dostaje „Kod ma 6 cyfr" i szuka błędu w kodzie, którego w polu już nie ma.
  .pipe(
    z
      .string()
      .min(1, 'Podaj kod z aplikacji')
      .regex(/^\d{6}$/, 'Kod ma 6 cyfr'),
  );
/** Kod zapasowy: 10 znaków, zapis z myślnikiem lub bez, wielkość liter bez znaczenia. */
export const recoveryCodeSchema = z
  .string({ error: 'Podaj kod zapasowy' })
  .transform((v: string) => v.normalize('NFKC').replace(/[\s-]/g, '').toLowerCase())
  .pipe(z.string().regex(/^[a-z2-7]{10}$/, 'Kod zapasowy ma 10 znaków, np. abcde-fgh23'));
