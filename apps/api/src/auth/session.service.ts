import { type Db, type DbOrTx, mobileDevices, mobileTokens, principals, sessions, users } from '@ap/db';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, ne } from 'drizzle-orm';
import { hashToken, newToken } from '../common/crypto';
import type { AuthUser, SessionRef } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { accountSetup, isDemo } from './demo';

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
        demoFlag: users.demo,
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
    const { lastSeenAt, createdAt, mustChangePassword, totpEnabledAt, demoFlag, ...rest } = row;
    // Kolejność kroków: najpierw własne hasło, potem weryfikacja dwuetapowa (wymagana poza kontem pokazowym).
    const demo = isDemo(this.cfg, { demo: demoFlag, role: rest.role });
    const setup = accountSetup(mustChangePassword, !!totpEnabledAt, demo);
    const user: AuthUser = { kind: 'user', ...rest, setup, demo };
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

  /** Koniec sesji jednego urządzenia aplikacji mobilnej (bez zdarzenia: to robi wywołujący). */
  async revokeDevice(deviceId: string, reason: string, tx: DbOrTx = this.db) {
    await tx
      .update(mobileDevices)
      .set({ revokedAt: new Date(), revokedReason: reason, apnsToken: null })
      .where(and(eq(mobileDevices.id, deviceId), isNull(mobileDevices.revokedAt)));
    await tx.delete(mobileTokens).where(eq(mobileTokens.deviceId, deviceId));
  }

  /** Wszystkie sesje osoby: przeglądarki i urządzenia aplikacji mobilnej. */
  async revokeAllForUser(userId: string, tx: DbOrTx = this.db, reason = 'logout_all') {
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await this.revokeMobile(tx, userId, null, reason);
  }

  /** Wylogowanie z pozostałych urządzeń (zmiana hasła, włączenie TOTP): zostaje tylko bieżąca sesja. */
  async revokeOthers(userId: string, keep: SessionRef, tx: DbOrTx = this.db, reason = 'password') {
    await tx
      .delete(sessions)
      .where(
        keep.channel === 'web'
          ? and(eq(sessions.userId, userId), ne(sessions.id, keep.id))
          : eq(sessions.userId, userId),
      );
    await this.revokeMobile(tx, userId, keep.channel === 'mobile' ? keep.id : null, reason);
  }

  /** Odwołuje aktywne urządzenia mobilne osoby (poza wskazanym) i usuwa ich tokeny. */
  private async revokeMobile(tx: DbOrTx, userId: string, keepDeviceId: string | null, reason: string) {
    const revoked = await tx
      .update(mobileDevices)
      .set({ revokedAt: new Date(), revokedReason: reason, apnsToken: null })
      .where(
        and(
          eq(mobileDevices.userId, userId),
          isNull(mobileDevices.revokedAt),
          keepDeviceId ? ne(mobileDevices.id, keepDeviceId) : undefined,
        ),
      )
      .returning({ id: mobileDevices.id });
    if (revoked.length)
      await tx.delete(mobileTokens).where(
        inArray(
          mobileTokens.deviceId,
          revoked.map((d) => d.id),
        ),
      );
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
