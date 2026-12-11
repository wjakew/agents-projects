import { type Db, type DbOrTx, principals, sessions, users } from '@ap/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, ne } from 'drizzle-orm';
import { hashToken, newToken } from '../common/crypto';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';

export const SESSION_COOKIE = 'ap_session';
const REFRESH_AFTER_MS = 60 * 60 * 1000;

export interface NewSession {
  token: string;
  expiresAt: Date;
}

@Injectable()
export class SessionService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private ttlMs() {
    return this.cfg.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  }

  private maxMs() {
    return this.cfg.SESSION_MAX_DAYS * 24 * 60 * 60 * 1000;
  }

  async create(
    userId: string,
    meta: { ip: string | null; userAgent: string | null },
    tx: DbOrTx = this.db,
  ): Promise<NewSession> {
    const token = newToken();
    const expiresAt = new Date(Date.now() + Math.min(this.ttlMs(), this.maxMs()));
    await tx.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt, ...meta });
    return { token, expiresAt };
  }

  /** Zwraca użytkownika sesji albo null. Przedłuża sesję (sliding expiration) najwyżej raz na godzinę. */
  async validate(token: string): Promise<{ user: AuthUser; renewed?: Date } | null> {
    const now = new Date();
    const [row] = await this.db
      .select({
        sessionId: sessions.id,
        lastSeenAt: sessions.lastSeenAt,
        createdAt: sessions.createdAt,
        id: users.id,
        email: users.email,
        role: users.role,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
        mustChangePassword: users.mustChangePassword,
        totpEnabledAt: users.totpEnabledAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(principals, eq(principals.id, users.id))
      .where(
        and(
          eq(sessions.tokenHash, hashToken(token)),
          gt(sessions.expiresAt, now),
          gt(sessions.createdAt, new Date(now.getTime() - this.maxMs())),
          eq(users.status, 'active'),
        ),
      )
      .limit(1);
    if (!row) return null;
    const { lastSeenAt, createdAt, mustChangePassword, totpEnabledAt, ...rest } = row;
    // Kolejność kroków: najpierw własne hasło, potem weryfikacja dwuetapowa (wymagana dla wszystkich).
    const setup = mustChangePassword ? 'password' : totpEnabledAt ? null : 'totp';
    const user: AuthUser = { kind: 'user', ...rest, setup };
    if (now.getTime() - lastSeenAt.getTime() < REFRESH_AFTER_MS) return { user };
    // Przedłużenie przy aktywności, ale nie dalej niż bezwzględny limit od zalogowania.
    const renewed = new Date(Math.min(now.getTime() + this.ttlMs(), createdAt.getTime() + this.maxMs()));
    await this.db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: renewed })
      .where(eq(sessions.id, row.sessionId));
    return { user, renewed };
  }

  async revoke(sessionId: string) {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
  }

  async revokeAllForUser(userId: string, tx: DbOrTx = this.db) {
    await tx.delete(sessions).where(eq(sessions.userId, userId));
  }

  /** Wylogowanie z pozostałych urządzeń (zmiana hasła): zostaje tylko bieżąca sesja. */
  async revokeOthers(userId: string, keepSessionId: string, tx: DbOrTx = this.db) {
    await tx.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)));
  }

  cookieOptions(expires: Date) {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: this.cfg.COOKIE_SECURE,
      path: '/',
      expires,
    };
  }
}
