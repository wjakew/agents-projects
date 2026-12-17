import { z } from 'zod';
import { emailSchema, recoveryCodeSchema, totpCodeSchema } from './credentials';
import type { EmailPreferenceDto } from './mail';

export const ROLES = ['admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ROLE_LABELS: Record<Role, string> = { admin: 'Admin', member: 'Member', viewer: 'Viewer' };

export const PASSWORD_MIN = 12;

export const roleSchema = z.enum(ROLES, { error: 'Nieprawidłowa rola' });
/**
 * Popularne hasła o długości co najmniej 12 znaków (z publicznych list wycieków) i ich rdzenie.
 * Sprawdzane lokalnie, bez wysyłania hasła do zewnętrznych usług (ASVS 2.1.7).
 */
const COMMON_PASSWORDS = new Set([
  'password1234',
  'password12345',
  'password123456',
  'passwordpassword',
  'qwertyuiopas',
  'qwertyuiop12',
  'qwerty123456',
  '123456789012',
  '1234567890ab',
  'abcdefghijkl',
  'iloveyou1234',
  'administrator',
  'administrator1',
  'welcome12345',
  'letmein12345',
  'zaq12wsxcde3',
  '1qaz2wsx3edc',
  'q1w2e3r4t5y6',
  'haslo1234567',
  'haslohaslo12',
  'mojehaslo123',
  'polska123456',
  'agentsproject',
  'changeme1234',
]);

/** Hasło trywialne: z listy popularnych, jeden powtórzony znak albo ciąg kolejnych znaków. */
export function isWeakPassword(pw: string): boolean {
  const p = pw.toLowerCase();
  if (COMMON_PASSWORDS.has(p)) return true;
  if (/^(.)\1+$/.test(p)) return true;
  let seq = true;
  for (let i = 1; i < p.length && seq; i++) {
    const d = p.charCodeAt(i) - p.charCodeAt(i - 1);
    seq = d === 1 || d === -1;
  }
  return seq;
}

export const passwordSchema = z
  .string({ error: 'Podaj hasło' })
  .min(PASSWORD_MIN, `Hasło musi mieć co najmniej ${PASSWORD_MIN} znaków`)
  .max(128, 'Hasło może mieć najwyżej 128 znaków')
  .refine((v) => !isWeakPassword(v), {
    error: 'To hasło jest zbyt popularne lub przewidywalne. Wybierz inne.',
  });
export const nameSchema = z
  .string({ error: 'Podaj imię i nazwisko' })
  .trim()
  .min(2, 'Imię i nazwisko musi mieć co najmniej 2 znaki')
  .max(80, 'Imię i nazwisko może mieć najwyżej 80 znaków');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ error: 'Podaj hasło' }).min(1, 'Podaj hasło').max(128),
});
export const createInvitationSchema = z.object({ email: emailSchema, role: roleSchema });
export const acceptInvitationSchema = z.object({ name: nameSchema, password: passwordSchema });
export const requestPasswordResetSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({ password: passwordSchema });
/** Usunięcie własnego konta (ADR-027): hasło i, przy włączonym TOTP, kod z aplikacji albo kod zapasowy. */
export const deleteAccountSchema = z
  .object({
    password: z.string({ error: 'Podaj hasło' }).min(1, 'Podaj hasło').max(128),
    code: totpCodeSchema.optional(),
    recoveryCode: recoveryCodeSchema.optional(),
  })
  .strict()
  .refine((v) => !(v.code && v.recoveryCode), { error: 'Podaj kod z aplikacji albo kod zapasowy, nie oba' });
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string({ error: 'Podaj obecne hasło' }).min(1, 'Podaj obecne hasło').max(128),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    error: 'Nowe hasło musi być inne niż obecne',
    path: ['newPassword'],
  });
export const updateUserSchema = z
  .object({
    role: roleSchema.optional(),
    status: z.enum(USER_STATUSES).optional(),
    demo: z.boolean().optional(),
  })
  .refine((v) => v.role !== undefined || v.status !== undefined || v.demo !== undefined, {
    error: 'Brak zmian do zapisania',
  });

export const loginTotpSchema = z.union(
  [z.object({ code: totpCodeSchema }).strict(), z.object({ recoveryCode: recoveryCodeSchema }).strict()],
  { error: 'Podaj kod z aplikacji albo kod zapasowy' },
);
export const totpEnableSchema = z.object({ code: totpCodeSchema });
export const setupPasswordSchema = z.object({ newPassword: passwordSchema });
/** Kreator pierwszego uruchomienia: pierwszy administrator (token, gdy serwer ma SETUP_TOKEN). */
export const onboardingAdminSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  token: z.string().max(200).optional(),
});
export type OnboardingAdminInput = z.infer<typeof onboardingAdminSchema>;
export interface OnboardingStatusDto {
  /** Brak kont: aplikacja czeka na pierwszego administratora. */
  needsAdmin: boolean;
  /** Serwer wymaga tokenu SETUP_TOKEN (z konfiguracji). */
  tokenRequired: boolean;
}
export const createUserSchema = z.object({ email: emailSchema, name: nameSchema, role: roleSchema });

export type LoginInput = z.infer<typeof loginSchema>;
export type LoginTotpInput = z.infer<typeof loginTotpSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/**
 * Konfiguracja konta wymagana przed korzystaniem z aplikacji:
 * password: zmiana hasła tymczasowego od administratora, totp: włączenie weryfikacji dwuetapowej.
 */
export type AccountSetup = 'password' | 'totp';
export interface MeDto {
  id: string;
  email: string;
  name: string;
  role: Role;
  avatarColor: string;
  notifyEmail: boolean;
  /** Typy powiadomień w e-mailu zbiorczym (zasady organizacji + wybór osoby). */
  emailTypes: EmailPreferenceDto[];
  /** Kolejny wymagany krok konfiguracji; null, gdy konto jest gotowe. */
  setup: AccountSetup | null;
  totpEnabled: boolean;
  /** Niewykorzystane kody zapasowe. */
  recoveryCodesLeft: number;
  /** Konto pokazowe (ADR-026): bez TOTP, bez zmiany hasła i ustawień weryfikacji dwuetapowej. */
  demo: boolean;
}
/** Ustawienia serwera dla panelu Użytkownicy (administrator). */
export interface UsersSettingsDto {
  /** Konta pokazowe bez TOTP są dozwolone (DEMO_ACCOUNTS=true, ADR-026). */
  demoAccounts: boolean;
}
export interface UserDto extends Omit<MeDto, 'notifyEmail' | 'emailTypes' | 'setup' | 'recoveryCodesLeft'> {
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  /** Hasło tymczasowe od administratora, jeszcze niezmienione. */
  mustChangePassword: boolean;
}
/** Wynik logowania hasłem: gotowa sesja albo drugi krok (kod z aplikacji). */
export interface LoginResultDto {
  status: 'ok' | 'totp_required';
}
export interface TotpSetupDto {
  /** Sekret base32 do wpisania ręcznie. */
  secret: string;
  /** otpauth://totp/… do zeskanowania jako kod QR. */
  uri: string;
}
export interface RecoveryCodesDto {
  codes: string[];
}
export interface CreatedUserDto {
  user: UserDto;
  /** Hasło tymczasowe, pokazane administratorowi jeden raz. */
  password: string;
}
export type InvitationStatus = 'pending' | 'expired';
export interface InvitationDto {
  id: string;
  email: string;
  role: Role;
  status: InvitationStatus;
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
}
export interface InvitationPreviewDto {
  email: string;
  role: Role;
  expiresAt: string;
}
export interface ProblemDto {
  type: string;
  title: string;
  status: number;
  detail?: string;
  errors?: { path: string; message: string }[];
}

const AVATAR_COLORS = [
  '#0c66e4',
  '#1f845a',
  '#c9372c',
  '#b65c02',
  '#6e5dc6',
  '#227d9b',
  '#943d73',
  '#5b7f24',
];
export function avatarColorFor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase();
}
export * from './activity';
export * from './agent-skill';
export * from './agents';
export * from './artifacts';
export * from './assistant';
export * from './chat';
export * from './collab';
export * from './credentials';
export * from './dashboard';
export * from './diagrams';
export * from './domain';
export * from './mail';
export * from './mobile';
export * from './realtime';
