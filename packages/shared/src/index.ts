import { z } from 'zod';

export const ROLES = ['admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ROLE_LABELS: Record<Role, string> = { admin: 'Admin', member: 'Member', viewer: 'Viewer' };

export const PASSWORD_MIN = 12;

export const roleSchema = z.enum(ROLES, { error: 'Nieprawidłowa rola' });
export const emailSchema = z
  .string({ error: 'Podaj adres e-mail' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Nieprawidłowy adres e-mail' }));
export const passwordSchema = z
  .string({ error: 'Podaj hasło' })
  .min(PASSWORD_MIN, `Hasło musi mieć co najmniej ${PASSWORD_MIN} znaków`)
  .max(128, 'Hasło może mieć najwyżej 128 znaków');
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
export const updateUserSchema = z
  .object({ role: roleSchema.optional(), status: z.enum(USER_STATUSES).optional() })
  .refine((v) => v.role !== undefined || v.status !== undefined, { error: 'Brak zmian do zapisania' });

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export interface MeDto {
  id: string;
  email: string;
  name: string;
  role: Role;
  avatarColor: string;
  notifyEmail: boolean;
}
export interface UserDto extends Omit<MeDto, 'notifyEmail'> {
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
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
export * from './agents';
export * from './collab';
export * from './domain';
export * from './realtime';
