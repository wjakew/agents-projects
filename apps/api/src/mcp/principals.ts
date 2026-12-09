import { agents, type Db, principals, users } from '@ap/db';
import type { PrincipalRef } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { asc, eq, or } from 'drizzle-orm';
import { InjectDb } from '../db/db.module';
import { pref } from '../work/common';

/** Aktywni ludzie i agenci do przypisania (ta sama lista co GET /principals). */
@Injectable()
export class PrincipalsService {
  constructor(@InjectDb() private readonly db: Db) {}

  list(): Promise<PrincipalRef[]> {
    return this.db
      .select(pref(principals))
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(or(eq(agents.status, 'active'), eq(users.status, 'active')))
      .orderBy(asc(principals.displayName)) as Promise<PrincipalRef[]>;
  }
}
