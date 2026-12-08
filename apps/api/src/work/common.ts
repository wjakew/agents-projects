import { counters, type DbOrTx, principals, users } from '@ap/db';
import type { PrincipalRef } from '@ap/shared';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  type PipeTransform,
} from '@nestjs/common';
import type { Column } from 'drizzle-orm';
import { eq, inArray, sql } from 'drizzle-orm';
import type { AuthUser } from '../common/decorators';

// ---------- Uprawnienia (faza 2) ----------
// Odczyt: każdy zalogowany. Tworzenie i edycja: Member i Admin.
// Usuwanie do kosza i przywracanie: Admin, autor obiektu albo lider projektu.

export function assertCanWrite(u: AuthUser) {
  if (u.role === 'viewer') throw new ForbiddenException('Rola Viewer ma dostęp tylko do podglądu');
}

export function assertCanDelete(u: AuthUser, o: { createdBy: string | null; leadId?: string | null }) {
  assertCanWrite(u);
  if (u.role === 'admin' || u.id === o.createdBy || (o.leadId && u.id === o.leadId)) return;
  throw new ForbiddenException('Usunąć może autor, lider projektu albo administrator');
}

// ---------- Aktorzy ----------

type PCols = { id: Column; displayName: Column; avatarColor: Column; kind: Column };
/** Kolumny PrincipalRef do selecta (działa też z aliasami tabeli principals). */
export function pref<T extends PCols>(t: T) {
  return { id: t.id, name: t.displayName, avatarColor: t.avatarColor, kind: t.kind } as {
    id: T['id'];
    name: T['displayName'];
    avatarColor: T['avatarColor'];
    kind: T['kind'];
  };
}
export const asRef = (p: PrincipalRef | null): PrincipalRef | null => (p?.id ? p : null);

/** Sprawdza, czy wskazane osoby istnieją i (dla ludzi) mają aktywne konta. */
export async function assertAssignable(db: DbOrTx, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return;
  const rows = await db
    .select({ id: principals.id, kind: principals.kind, status: users.status })
    .from(principals)
    .leftJoin(users, eq(users.id, principals.id))
    .where(inArray(principals.id, wanted));
  const ok = new Set(rows.filter((r) => r.kind === 'agent' || r.status === 'active').map((r) => r.id));
  if (wanted.some((id) => !ok.has(id)))
    throw new BadRequestException('Wskazana osoba nie istnieje lub jest zablokowana');
}

// ---------- Klucze biznesowe ----------

/** Atomowy licznik: kolejny numer w zakresie (np. project:<id>, task, note). */
export async function nextNumber(tx: DbOrTx, scope: string): Promise<number> {
  const [r] = await tx
    .insert(counters)
    .values({ scope, value: 1 })
    .onConflictDoUpdate({ target: counters.scope, set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return r!.value;
}

/** Normalizuje klucz z URL (WEB-12, t-3) albo zwraca 404 dla nieprawidłowego. */
export class KeyPipe implements PipeTransform<string, string> {
  constructor(private readonly re: RegExp) {}
  transform(v: string): string {
    const k = String(v ?? '').toUpperCase();
    if (!this.re.test(k)) throw new NotFoundException('Nie znaleziono');
    return k;
  }
}
export const TASK_KEY = /^[A-Z][A-Z0-9]{0,9}-\d{1,9}$/;
export const NOTE_KEY = /^N-\d{1,9}$/;
export const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;

export const likeEscape = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
export const iso = (d: Date) => d.toISOString();
export const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

/** Błąd unikalności Postgresa (23505), także opakowany przez drizzle. */
export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}
