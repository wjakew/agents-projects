import { type Db, principals, users } from '@ap/db';
import type { UpdateUserInput, UserDto } from '@ap/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, eq, ne } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { SessionService } from '../auth/session.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

@Injectable()
export class UsersService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  async list(): Promise<UserDto[]> {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
      })
      .from(users)
      .innerJoin(principals, eq(principals.id, users.id))
      .orderBy(asc(users.createdAt));
    return rows.map((r) => ({ ...r, lastLoginAt: iso(r.lastLoginAt), createdAt: r.createdAt.toISOString() }));
  }

  async update(actor: AuthUser, id: string, input: UpdateUserInput): Promise<UserDto> {
    await this.db.transaction(async (tx) => {
      const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update').limit(1);
      if (!target) throw new NotFoundException('Nie znaleziono użytkownika');
      if (id === actor.id && input.status === 'disabled')
        throw new ConflictException('Nie możesz zablokować własnego konta');
      const losesAdmin =
        target.role === 'admin' &&
        target.status === 'active' &&
        ((input.role && input.role !== 'admin') || input.status === 'disabled');
      if (losesAdmin) {
        // Blokada wierszy administratorów, żeby dwie równoległe zmiany nie zostawiły systemu bez admina.
        await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
          .for('update');
        const [c] = await tx
          .select({ n: count() })
          .from(users)
          .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, id)));
        if (!c?.n) throw new ConflictException('Musi zostać co najmniej jeden aktywny administrator');
      }
      await tx
        .update(users)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(users.id, id));
      if (input.status === 'disabled') await this.sessions.revokeAllForUser(id, tx);
      const diff: Record<string, unknown> = {};
      if (input.role && input.role !== target.role) diff.role = [target.role, input.role];
      if (input.status && input.status !== target.status) diff.status = [target.status, input.status];
      await this.audit.record(tx, {
        type: 'user.updated',
        actorId: actor.id,
        objectType: 'user',
        objectId: id,
        data: diff,
      });
    });
    const u = (await this.list()).find((x) => x.id === id);
    if (!u) throw new NotFoundException('Nie znaleziono użytkownika');
    return u;
  }
}
