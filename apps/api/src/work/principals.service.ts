import { agents, type Db, principals, users } from '@ap/db';
import type { PrincipalRef, PrincipalSearchItemDto, PrincipalSearchQuery } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, ilike, or, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan } from './access';
import { likeEscape, pref } from './common';

const active = () => or(eq(agents.status, 'active'), eq(users.status, 'active'));

/** Aktywni ludzie i agenci: przypisania (assigneeId, leadId) i @wzmianki. */
@Injectable()
export class PrincipalsService {
  constructor(@InjectDb() private readonly db: Db) {}

  list(): Promise<PrincipalRef[]> {
    return this.db
      .select(pref(principals))
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(active())
      .orderBy(asc(principals.displayName)) as Promise<PrincipalRef[]>;
  }

  /**
   * Wyszukiwanie po nazwie (ludzie: także po e-mailu, ale tylko dla ludzi pytających; agent e-maili
   * nie dostaje i po nich nie szuka). Najpierw nazwy zaczynające się od frazy, potem słowa
   * zaczynające się od frazy, potem pozostałe dopasowania.
   */
  async search(actor: Actor, q: PrincipalSearchQuery): Promise<PrincipalSearchItemDto[]> {
    assertCan(actor, 'users', 'read');
    const text = q.q.replace(/^@/, '').trim();
    const where: (SQL | undefined)[] = [active()];
    if (q.kind) where.push(eq(principals.kind, q.kind));
    if (text) {
      const byName = ilike(principals.displayName, likeEscape(text));
      where.push(actor.kind === 'user' ? or(byName, ilike(users.email, likeEscape(text))) : byName);
    }
    const lower = text.toLowerCase();
    const rank = text
      ? sql<number>`case
          when lower(${principals.displayName}) = ${lower} then 0
          when lower(${principals.displayName}) like ${`${lower.replace(/[\\%_]/g, (m) => `\\${m}`)}%`} then 1
          when lower(${principals.displayName}) like ${`% ${lower.replace(/[\\%_]/g, (m) => `\\${m}`)}%`} then 2
          else 3 end`
      : undefined;
    const rows = (await this.db
      .select(pref(principals))
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(and(...where))
      .orderBy(...(rank ? [rank] : []), asc(principals.displayName))
      .limit(q.limit)) as PrincipalRef[];
    return rows.map((p) => ({ ...p, mention: `@${p.name}`, assignable: true }));
  }
}
