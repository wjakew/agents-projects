import { describe, expect, it } from 'vitest';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  initials,
  loginSchema,
  totpCodeSchema,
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

describe('wzmianki', () => {
  const people = [
    { id: 'a', name: 'Anna' },
    { id: 'an', name: 'Anna Nowak' },
    { id: 'h', name: 'Hermes' },
  ];
  it('wybiera najdłuższe dopasowanie i ignoruje wielkość liter', async () => {
    const { findMentions } = await import('./index');
    expect(findMentions('Dzięki. @hermes pomiń, @Anna Nowak sprawdzi', people).sort()).toEqual(['an', 'h']);
  });
  it('pomija adresy e-mail i częściowe słowa', async () => {
    const { findMentions } = await import('./index');
    expect(findMentions('pisz na x@Hermes.pl albo @Hermesik', people)).toEqual([]);
    expect(findMentions('@Anna, zobacz', people)).toEqual(['a']);
  });
});

describe('zadania', () => {
  it('normalizuje etykiety i klucz rodzica', async () => {
    const { createTaskSchema } = await import('./index');
    const t = createTaskSchema.parse({ title: 'X', labels: ['bug', 'Bug', ' release '], parentKey: 'web-1' });
    expect(t.labels).toEqual(['Bug', 'release']);
    expect(t.parentKey).toBe('WEB-1');
  });
});

describe('kod z aplikacji uwierzytelniającej', () => {
  it('przyjmuje sześć cyfr', () => {
    expect(totpCodeSchema.parse('123456')).toBe('123456');
  });
  it('usuwa spację i myślnik ASCII', () => {
    expect(totpCodeSchema.parse('123 456')).toBe('123456');
    expect(totpCodeSchema.parse('123-456')).toBe('123456');
  });
  it('usuwa myślnik nierozdzielający i półpauzę', () => {
    expect(totpCodeSchema.parse('123\u2011456')).toBe('123456');
    expect(totpCodeSchema.parse('123\u2013456')).toBe('123456');
  });
  it('sprowadza cyfry pełnej szerokości z trybu IME do ASCII', () => {
    expect(totpCodeSchema.parse('\uff11\uff12\uff13\uff14\uff15\uff16')).toBe('123456');
  });
  it('usuwa znak zerowej szerokości doklejony przez autouzupełnianie', () => {
    expect(totpCodeSchema.parse('123456\u200b')).toBe('123456');
  });
  it('odrzuca niepełny kod i litery', () => {
    expect(totpCodeSchema.safeParse('12345').success).toBe(false);
    expect(totpCodeSchema.safeParse('12345a').success).toBe(false);
  });
});

describe('puste pole kodu', () => {
  it('mówi „podaj kod", a nie „kod ma 6 cyfr"', () => {
    const r = totpCodeSchema.safeParse('');
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Podaj kod z aplikacji');
  });
  it('spacje same w sobie też dają „podaj kod"', () => {
    const r = totpCodeSchema.safeParse('   ');
    expect(r.error?.issues[0]?.message).toBe('Podaj kod z aplikacji');
  });
});
