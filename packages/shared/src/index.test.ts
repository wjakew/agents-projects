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

import { createTaskSchema, positionBetween, projectKeySchema, updateTaskSchema } from './domain';

describe('domena', () => {
  it('normalizuje i waliduje klucz projektu', () => {
    expect(projectKeySchema.parse(' web2 ')).toBe('WEB2');
    expect(projectKeySchema.safeParse('W').success).toBe(false);
    expect(projectKeySchema.safeParse('1AB').success).toBe(false);
  });
  it('zadanie bez projektu i bez osoby jest poprawne', () => {
    const t = createTaskSchema.parse({ title: 'Odnowić domenę' });
    expect(t).toMatchObject({ status: 'todo', priority: 'medium', description: '' });
    expect(t.projectKey).toBeUndefined();
  });
  it('odrzuca złą datę i pustą zmianę', () => {
    expect(createTaskSchema.safeParse({ title: 'x', dueDate: '2026-13-45' }).success).toBe(false);
    expect(updateTaskSchema.safeParse({}).success).toBe(false);
    expect(updateTaskSchema.safeParse({ assigneeId: null }).success).toBe(true);
  });
  it('liczy pozycję między sąsiadami', () => {
    expect(positionBetween(null, null)).toBe(1024);
    expect(positionBetween(1024, null)).toBe(2048);
    expect(positionBetween(null, 1024)).toBe(0);
    expect(positionBetween(1024, 2048)).toBe(1536);
  });
});
