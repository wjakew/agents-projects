import { type Db, invitations, principals, users } from '@ap/db';
import {
  avatarColorFor,
  type CreatedUserDto,
  type CreateUserInput,
  type UpdateUserInput,
  type UserDto,
  type UsersSettingsDto,
} from '@ap/shared';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import { SessionService } from '../auth/session.service';
import { newTemporaryPassword } from '../auth/totp';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

@Injectable()
export class UsersService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  settings(): UsersSettingsDto {
    return { demoAccounts: this.cfg.DEMO_ACCOUNTS };
  }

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
        mustChangePassword: users.mustChangePassword,
        totpEnabledAt: users.totpEnabledAt,
        demo: users.demo,
      })
      .from(users)
      .innerJoin(principals, eq(principals.id, users.id))
      // Usunięte konta (ADR-027) nie są osobami do przypisania ani do zarządzania.
      .where(isNull(users.deletedAt))
      .orderBy(asc(users.createdAt));
    return rows.map(({ totpEnabledAt, ...r }) => ({
      ...r,
      totpEnabled: !!totpEnabledAt,
      lastLoginAt: iso(r.lastLoginAt),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /**
   * Konto bez zaproszenia: losowe hasło tymczasowe, pokazane administratorowi jeden raz.
   * Przy pierwszym logowaniu użytkownik ustawia własne hasło i włącza TOTP.
   */
  async create(actor: AuthUser, input: CreateUserInput): Promise<CreatedUserDto> {
    const password = newTemporaryPassword();
    const passwordHash = await hashPassword(password);
    const id = await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(sql`lower(${users.email})`, input.email.toLowerCase()))
        .limit(1);
      if (existing) throw new ConflictException('Konto z tym adresem e-mail już istnieje');
      // Otwarte zaproszenie na ten adres traci sens: konto już jest.
      await tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(sql`lower(${invitations.email})`, input.email.toLowerCase()),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
          ),
        );
      const [p] = await tx
        .insert(principals)
        .values({ kind: 'user', displayName: input.name, avatarColor: avatarColorFor(input.email) })
        .returning({ id: principals.id });
      await tx
        .insert(users)
        .values({ id: p!.id, email: input.email, passwordHash, role: input.role, mustChangePassword: true });
      await this.audit.record(tx, {
        type: 'user.created',
        actorId: actor.id,
        objectType: 'user',
        objectId: p!.id,
        data: { email: input.email, role: input.role, via: 'admin' },
      });
      return p!.id;
    });
    const user = (await this.list()).find((x) => x.id === id);
    if (!user) throw new NotFoundException('Nie znaleziono użytkownika');
    return { user, password };
  }

  async update(actor: AuthUser, id: string, input: UpdateUserInput): Promise<UserDto> {
    await this.db.transaction(async (tx) => {
      const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update').limit(1);
      if (!target || target.deletedAt) throw new NotFoundException('Nie znaleziono użytkownika');
      if (id === actor.id && input.status === 'disabled')
        throw new ConflictException('Nie możesz zablokować własnego konta');
      // Konto pokazowe (ADR-026): tylko na instancji z DEMO_ACCOUNTS=true i nigdy z rolą administratora.
      const demo = input.demo ?? target.demo;
      const role = input.role ?? target.role;
      if (input.demo && !target.demo && !this.cfg.DEMO_ACCOUNTS)
        throw new ConflictException('Konta pokazowe są wyłączone na tym serwerze (DEMO_ACCOUNTS)');
      if (demo && role === 'admin')
        throw new ConflictException('Konto pokazowe nie może mieć roli administratora');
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
      if (input.demo !== undefined && input.demo !== target.demo) diff.demo = [target.demo, input.demo];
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
