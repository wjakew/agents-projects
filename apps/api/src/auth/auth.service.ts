import { type Db, passwordResets, principals, users } from '@ap/db';
import type { LoginTotpInput, MeDto } from '@ap/shared';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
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
import { RedisService } from '../redis/redis.service';
import { hashPassword, verifyPassword } from './password';
import { type NewSession, SessionService } from './session.service';
import { TotpService } from './totp.service';

const RESET_TTL_MS = 60 * 60 * 1000;
const LOCKOUT_WINDOW_S = 15 * 60;
/** Drugi krok logowania: 5 minut i 5 prób na jedno podanie hasła. */
const MFA_TTL_S = 5 * 60;
const MFA_MAX_ATTEMPTS = 5;
type Meta = { ip: string | null; userAgent: string | null };
/** Po haśle: gotowa sesja albo bilet drugiego kroku (TOTP lub kod zapasowy). */
export type LoginResult = ({ kind: 'session' } & NewSession) | { kind: 'totp'; ticket: string };

@Injectable()
export class AuthService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly redis: RedisService,
    private readonly totp: TotpService,
  ) {}

  private readonly log = new Logger('Auth');

  /** Licznik nieudanych logowań na konto (klucz: skrót adresu, bez e-maila w Redisie). */
  private failKey(email: string) {
    return `${this.redis.prefix}:login-fail:${hashToken(email.toLowerCase())}`;
  }

  private findByEmail(email: string) {
    return this.db
      .select({
        id: users.id,
        passwordHash: users.passwordHash,
        status: users.status,
        totpEnabledAt: users.totpEnabledAt,
      })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email.toLowerCase()))
      .limit(1)
      .then((r) => r[0]);
  }

  private mfaKey(ticket: string) {
    return `${this.redis.prefix}:mfa:${hashToken(ticket)}`;
  }

  /** Blokada per konto chroni przed zgadywaniem hasła i kodów z wielu adresów IP (limit per IP jest osobno). */
  private async assertNotLocked(key: string, meta: Meta) {
    const fails = Number((await this.redis.client.get(key)) ?? 0);
    if (fails >= this.cfg.LOGIN_LOCKOUT_ATTEMPTS) {
      this.log.warn(`auth.login_locked account=${key.slice(-12)} ip=${meta.ip ?? '-'}`);
      throw new HttpException(
        { detail: 'Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za 15 minut albo zresetuj hasło.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private recordFail(key: string) {
    return this.redis.client.multi().incr(key).expire(key, LOCKOUT_WINDOW_S).exec();
  }

  async login(email: string, password: string, meta: Meta): Promise<LoginResult> {
    const key = this.failKey(email);
    await this.assertNotLocked(key, meta);
    const user = await this.findByEmail(email);
    const ok = await verifyPassword(user?.passwordHash, password);
    if (!user || !ok) {
      await this.recordFail(key);
      this.log.warn(`auth.login_failed account=${key.slice(-12)} ip=${meta.ip ?? '-'} known=${!!user}`);
      throw new UnauthorizedException('Nieprawidłowy e-mail lub hasło');
    }
    if (user.status !== 'active')
      throw new ForbiddenException('Konto jest zablokowane. Skontaktuj się z administratorem.');
    if (user.totpEnabledAt) {
      // Licznik nieudanych prób zostaje: kasujemy go dopiero po poprawnym kodzie.
      const ticket = newToken();
      await this.redis.client.set(
        this.mfaKey(ticket),
        JSON.stringify({ userId: user.id, email: email.toLowerCase(), attempts: 0 }),
        'EX',
        MFA_TTL_S,
      );
      return { kind: 'totp', ticket };
    }
    // Bez TOTP sesja działa tylko na konfigurację konta (AuthGuard + AllowDuringSetup).
    await this.redis.client.del(key);
    return { kind: 'session', ...(await this.startSession(user.id, meta, 'password')) };
  }

  /** Drugi krok logowania: kod z aplikacji albo jednorazowy kod zapasowy. */
  async loginTotp(ticket: string, input: LoginTotpInput, meta: Meta): Promise<NewSession> {
    const mfaKey = this.mfaKey(ticket);
    const raw = ticket ? await this.redis.client.get(mfaKey) : null;
    if (!raw) throw new UnauthorizedException('Logowanie wygasło. Podaj e-mail i hasło ponownie.');
    const ch = JSON.parse(raw) as { userId: string; email: string; attempts: number };
    const key = this.failKey(ch.email);
    await this.assertNotLocked(key, meta);
    const [user] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, ch.userId));
    if (user?.status !== 'active') {
      await this.redis.client.del(mfaKey);
      throw new ForbiddenException('Konto jest zablokowane. Skontaktuj się z administratorem.');
    }
    const method = 'code' in input ? 'totp' : 'recovery';
    const ok =
      'code' in input
        ? await this.totp.checkCode(ch.userId, input.code)
        : await this.totp.useRecoveryCode(this.db, ch.userId, input.recoveryCode);
    if (!ok) {
      await this.recordFail(key);
      ch.attempts += 1;
      if (ch.attempts >= MFA_MAX_ATTEMPTS) await this.redis.client.del(mfaKey);
      else await this.redis.client.set(mfaKey, JSON.stringify(ch), 'KEEPTTL');
      this.log.warn(`auth.totp_failed user=${ch.userId} method=${method} ip=${meta.ip ?? '-'}`);
      throw new UnauthorizedException(
        ch.attempts >= MFA_MAX_ATTEMPTS
          ? 'Zbyt wiele błędnych kodów. Zaloguj się ponownie.'
          : method === 'totp'
            ? 'Nieprawidłowy kod z aplikacji'
            : 'Nieprawidłowy lub wykorzystany kod zapasowy',
      );
    }
    await this.redis.client.del(mfaKey, key);
    return this.startSession(ch.userId, meta, method);
  }

  private startSession(userId: string, meta: Meta, method: 'password' | 'totp' | 'recovery') {
    return this.db.transaction(async (tx) => {
      const s = await this.sessions.create(userId, meta, tx);
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
      await this.audit.record(tx, {
        type: 'auth.login',
        actorId: userId,
        objectType: 'user',
        objectId: userId,
        data: { ip: meta.ip, method },
      });
      return s;
    });
  }

  async me(u: AuthUser): Promise<MeDto> {
    const [r] = await this.db
      .select({ notifyEmail: users.notifyEmail, totpEnabledAt: users.totpEnabledAt })
      .from(users)
      .where(eq(users.id, u.id));
    const totpEnabled = !!r?.totpEnabledAt;
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      avatarColor: u.avatarColor,
      notifyEmail: r?.notifyEmail ?? true,
      setup: u.setup,
      totpEnabled,
      recoveryCodesLeft: totpEnabled ? await this.totp.codesLeft(u.id) : 0,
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
    await this.db.transaction(async (tx) => {
      // Ważny jest tylko najnowszy link: wcześniejsze przestają działać.
      await tx
        .update(passwordResets)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
      await tx.insert(passwordResets).values({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
      });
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
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
        .where(eq(users.id, reset.userId));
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
    this.log.log(`auth.logout user=${u.id}`);
  }

  async logoutAll(u: AuthUser) {
    await this.db.transaction(async (tx) => {
      await this.sessions.revokeAllForUser(u.id, tx);
      await this.audit.record(tx, {
        type: 'auth.logout_all',
        actorId: u.id,
        objectType: 'user',
        objectId: u.id,
      });
    });
  }

  /** Zmiana hasła po podaniu obecnego. Kończy sesje na innych urządzeniach. */
  async changePassword(u: AuthUser, current: string, next: string): Promise<void> {
    const [row] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, u.id));
    if (!(await verifyPassword(row?.passwordHash, current))) {
      this.log.warn(`auth.password_change_failed user=${u.id}`);
      throw new BadRequestException({
        detail: 'Obecne hasło jest nieprawidłowe',
        errors: [{ path: 'currentPassword', message: 'Obecne hasło jest nieprawidłowe' }],
      });
    }
    const passwordHash = await hashPassword(next);
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
        .where(eq(users.id, u.id));
      await this.sessions.revokeOthers(u.id, u.sessionId, tx);
      await this.audit.record(tx, {
        type: 'auth.password_changed',
        actorId: u.id,
        objectType: 'user',
        objectId: u.id,
      });
    });
  }

  /**
   * Własne hasło w miejsce tymczasowego od administratora. Bez podawania obecnego:
   * użytkownik zalogował się nim przed chwilą, a sesja działa tylko na konfigurację konta.
   */
  async setupPassword(u: AuthUser, next: string): Promise<void> {
    const [row] = await this.db
      .select({ passwordHash: users.passwordHash, must: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, u.id));
    if (!row?.must) throw new BadRequestException('Hasło zmienisz w ustawieniach konta (Bezpieczeństwo)');
    if (await verifyPassword(row.passwordHash, next))
      throw new BadRequestException({
        detail: 'Nowe hasło musi być inne niż tymczasowe',
        errors: [{ path: 'newPassword', message: 'Nowe hasło musi być inne niż tymczasowe' }],
      });
    const passwordHash = await hashPassword(next);
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: false, updatedAt: new Date() })
        .where(eq(users.id, u.id));
      await this.sessions.revokeOthers(u.id, u.sessionId, tx);
      await this.audit.record(tx, {
        type: 'auth.password_changed',
        actorId: u.id,
        objectType: 'user',
        objectId: u.id,
        data: { temporary: true },
      });
    });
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
