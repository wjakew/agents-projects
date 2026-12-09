import { type Db, passwordResets, principals, users } from '@ap/db';
import type { MeDto } from '@ap/shared';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { hashToken, newToken } from '../common/crypto';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { MailService } from '../mail/mail.service';
import { hashPassword, verifyPassword } from './password';
import { type NewSession, SessionService } from './session.service';

const RESET_TTL_MS = 60 * 60 * 1000;
type Meta = { ip: string | null; userAgent: string | null };

@Injectable()
export class AuthService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private findByEmail(email: string) {
    return this.db
      .select({ id: users.id, passwordHash: users.passwordHash, status: users.status })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email.toLowerCase()))
      .limit(1)
      .then((r) => r[0]);
  }

  async login(email: string, password: string, meta: Meta): Promise<NewSession> {
    const user = await this.findByEmail(email);
    const ok = await verifyPassword(user?.passwordHash, password);
    if (!user || !ok) throw new UnauthorizedException('Nieprawidłowy e-mail lub hasło');
    if (user.status !== 'active')
      throw new ForbiddenException('Konto jest zablokowane. Skontaktuj się z administratorem.');
    return this.db.transaction(async (tx) => {
      const s = await this.sessions.create(user.id, meta, tx);
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await this.audit.record(tx, {
        type: 'auth.login',
        actorId: user.id,
        objectType: 'user',
        objectId: user.id,
        data: { ip: meta.ip },
      });
      return s;
    });
  }

  async me(u: AuthUser): Promise<MeDto> {
    const [r] = await this.db
      .select({ notifyEmail: users.notifyEmail })
      .from(users)
      .where(eq(users.id, u.id));
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      avatarColor: u.avatarColor,
      notifyEmail: r?.notifyEmail ?? true,
    };
  }

  async updatePreferences(u: AuthUser, input: { notifyEmail?: boolean }): Promise<MeDto> {
    await this.db
      .update(users)
      .set({ notifyEmail: input.notifyEmail, updatedAt: new Date() })
      .where(eq(users.id, u.id));
    return this.me(u);
  }

  /** Zawsze kończy się sukcesem, żeby nie zdradzać, czy konto istnieje. */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.findByEmail(email);
    if (user?.status !== 'active') return;
    const token = newToken();
    await this.db.insert(passwordResets).values({
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    });
    await this.mail.sendPasswordReset(email, `${this.cfg.WEB_ORIGIN}/reset-password/${token}`);
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    await this.db.transaction(async (tx) => {
      const [reset] = await tx
        .select({ id: passwordResets.id, userId: passwordResets.userId })
        .from(passwordResets)
        .where(
          and(
            eq(passwordResets.tokenHash, hashToken(token)),
            isNull(passwordResets.usedAt),
            gt(passwordResets.expiresAt, new Date()),
          ),
        )
        .for('update')
        .limit(1);
      if (!reset) throw new NotFoundException('Link do resetu hasła jest nieważny lub wygasł');
      await tx.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, reset.id));
      await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, reset.userId));
      await this.sessions.revokeAllForUser(reset.userId, tx);
      await this.audit.record(tx, {
        type: 'auth.password_reset',
        actorId: reset.userId,
        objectType: 'user',
        objectId: reset.userId,
      });
    });
  }

  async logout(u: AuthUser) {
    await this.sessions.revoke(u.sessionId);
  }

  async displayName(id: string): Promise<string> {
    const [p] = await this.db
      .select({ n: principals.displayName })
      .from(principals)
      .where(eq(principals.id, id))
      .limit(1);
    return p?.n ?? 'Administrator';
  }
}
