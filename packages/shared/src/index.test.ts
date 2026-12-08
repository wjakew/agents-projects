import { describe, expect, it } from 'vitest';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  initials,
  loginSchema,
  updateUserSchema,
} from './index';

describe('schematy', () => {
  it('normalizuje e-mail', () => {
    expect(loginSchema.parse({ email: '  Anna@Firma.PL ', password: 'x' }).email).toBe('anna@firma.pl');
  });
  it('odrzuca krótkie hasło przy akceptacji zaproszenia', () => {
    const r = acceptInvitationSchema.safeParse({ name: 'Anna Nowak', password: 'krotkie' });
    expect(r.success).toBe(false);
  });
  it('odrzuca nieznaną rolę', () => {
    expect(createInvitationSchema.safeParse({ email: 'a@b.pl', role: 'owner' }).success).toBe(false);
  });
  it('wymaga co najmniej jednej zmiany użytkownika', () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
    expect(updateUserSchema.safeParse({ role: 'viewer' }).success).toBe(true);
  });
  it('liczy inicjały', () => {
    expect(initials('Anna Maria Nowak')).toBe('AN');
    expect(initials('hermes')).toBe('H');
  });
});
