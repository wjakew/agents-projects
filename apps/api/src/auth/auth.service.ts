import {
  agents,
  type Db,
  emailDeliveries,
  mobileDevices,
  notifications,
  passwordResets,
  principals,
  projectMembers,
  recoveryCodes,
  savedFilters,
  users,
} from '@ap/db';
import type { DeleteAccountInput, LoginTotpInput, MeDto } from '@ap/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, count, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { hashToken, newToken } from '../common/crypto';
import { type AuthUser, sessionRef } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { MailService } from '../mail/mail.service';
import { NotificationPolicyService } from '../mail/notification-policy.service';
import { RedisService } from '../redis/redis.service';
import { assertNotDemo, isDemo } from './demo';
import { hashPassword, verifyPassword } from './password';
import { type NewSession, SessionService } from './session.service';
import { TotpService } from './totp.service';

/** Podpis treści osoby, która usunęła konto (ADR-027). */
export const DELETED_USER_NAME = 'Usunięty użytkownik';
const DELETED_USER_COLOR = '#6b778c';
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
    private readonly policy: NotificationPolicyService,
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
        role: users.role,
        demo: users.demo,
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

  /**
   * Pierwszy krok logowania wspólny dla przeglądarki i aplikacji mobilnej: blokada konta, hasło, status.
   * Licznik nieudanych prób zostaje do poprawnego drugiego kroku.
   */
  async checkPassword(email: string, password: string, meta: Meta) {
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
    return {
      id: user.id,
      totpEnabled: !!user.totpEnabledAt,
      // Konto pokazowe (ADR-026): bez drugiego kroku, nawet jeśli ma włączone TOTP.
      demo: isDemo(this.cfg, user),
      clearFails: () => this.redis.client.del(key),
    };
  }

  /**
   * Bilet drugiego kroku (5 minut, 5 prób). `extra` wiąże bilet z kanałem: bilet aplikacji mobilnej
   * (prefiks ap_mfa_) nie zadziała w przeglądarce i odwrotnie.
   */
  async issueMfaTicket(
    userId: string,
    email: string,
    extra?: Record<string, unknown>,
    prefix = '',
  ): Promise<{ ticket: string; expiresIn: number }> {
    const ticket = `${prefix}${newToken()}`;
    await this.redis.client.set(
      this.mfaKey(ticket),
      JSON.stringify({ userId, email: email.toLowerCase(), attempts: 0, extra: extra ?? null }),
      'EX',
      MFA_TTL_S,
    );
    return { ticket, expiresIn: MFA_TTL_S };
  }

  async login(email: string, password: string, meta: Meta): Promise<LoginResult> {
    const user = await this.checkPassword(email, password, meta);
    if (user.totpEnabled && !user.demo)
      return { kind: 'totp', ticket: (await this.issueMfaTicket(user.id, email)).ticket };
    // Bez TOTP sesja działa tylko na konfigurację konta (AuthGuard + AllowDuringSetup); konto pokazowe w pełni.
    await user.clearFails();
    return { kind: 'session', ...(await this.startSession(user.id, meta, 'password', user.demo)) };
  }

  /**
   * Drugi krok: kod z aplikacji albo jednorazowy kod zapasowy. `check` sprawdza dane biletu (np. klucz
   * urządzenia) zanim zostanie zużyta próba kodu. Zwraca osobę i metodę; bilet jest kasowany.
   */
  async verifyMfa(
    ticket: string,
    input: LoginTotpInput,
    meta: Meta,
    check: (extra: Record<string, unknown> | null) => void = (extra) => {
      if (extra) throw new UnauthorizedException('Logowanie wygasło. Podaj e-mail i hasło ponownie.');
    },
  ): Promise<{ userId: string; method: 'totp' | 'recovery'; extra: Record<string, unknown> | null }> {
    const mfaKey = this.mfaKey(ticket);
    const raw = ticket ? await this.redis.client.get(mfaKey) : null;
    if (!raw) throw new UnauthorizedException('Logowanie wygasło. Podaj e-mail i hasło ponownie.');
    const ch = JSON.parse(raw) as {
      userId: string;
      email: string;
      attempts: number;
      extra?: Record<string, unknown> | null;
    };
    const extra = ch.extra ?? null;
    check(extra);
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
    return { userId: ch.userId, method, extra };
  }

  /** Drugi krok logowania w przeglądarce. */
  async loginTotp(ticket: string, input: LoginTotpInput, meta: Meta): Promise<NewSession> {
    const r = await this.verifyMfa(ticket, input, meta);
    return this.startSession(r.userId, meta, r.method);
  }

  /**
   * Ponowne potwierdzenie kodem TOTP zalogowanej osoby (step-up w aplikacji mobilnej). Błędne kody liczą się
   * do tej samej blokady konta co logowanie.
   */
  async confirmTotp(u: AuthUser, code: string, meta: Meta): Promise<void> {
    const key = this.failKey(u.email);
    await this.assertNotLocked(key, meta);
    if (await this.totp.checkCode(u.id, code)) {
      await this.redis.client.del(key);
      return;
    }
    await this.recordFail(key);
    this.log.warn(`auth.step_up_failed user=${u.id} ip=${meta.ip ?? '-'}`);
    throw new BadRequestException({
      detail: 'Nieprawidłowy kod. Sprawdź, czy zegar telefonu jest ustawiony automatycznie.',
      errors: [{ path: 'code', message: 'Nieprawidłowy kod' }],
    });
  }

  private startSession(userId: string, meta: Meta, method: 'password' | 'totp' | 'recovery', demo = false) {
    return this.db.transaction(async (tx) => {
      const s = await this.sessions.create(userId, meta, tx);
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));
      await this.audit.record(tx, {
        type: 'auth.login',
        actorId: userId,
        objectType: 'user',
        objectId: userId,
        data: { ip: meta.ip, method, ...(demo ? { demo: true } : {}) },
      });
      return s;
    });
  }

  async me(u: AuthUser): Promise<MeDto> {
    const [r] = await this.db
      .select({
        notifyEmail: users.notifyEmail,
        emailTypes: users.emailTypes,
        totpEnabledAt: users.totpEnabledAt,
      })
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
      emailTypes: await this.policy.emailPreferences({
        notifyEmail: r?.notifyEmail ?? true,
        emailTypes: r?.emailTypes ?? null,
      }),
      setup: u.setup,
      totpEnabled,
      recoveryCodesLeft: totpEnabled ? await this.totp.codesLeft(u.id) : 0,
      demo: !!u.demo,
    };
  }

  async updatePreferences(
    u: AuthUser,
    input: { notifyEmail?: boolean; emailTypes?: string[] | null },
  ): Promise<MeDto> {
    const emailTypes =
      input.emailTypes === undefined ? undefined : await this.policy.normalizeEmailTypes(input.emailTypes);
    await this.db
      .update(users)
      .set({ notifyEmail: input.notifyEmail, emailTypes, updatedAt: new Date() })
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
    if (u.mobile) await this.sessions.revokeDevice(u.sessionId, 'logout');
    else await this.sessions.revoke(u.sessionId);
    this.log.log(`auth.logout user=${u.id}${u.mobile ? ` device=${u.sessionId}` : ''}`);
  }

  /**
   * Usunięcie własnego konta (ADR-027): potwierdzenie hasłem i drugim składnikiem, potem anonimizacja w jednej
   * transakcji. Treści osoby zostają (podpisane „Usunięty użytkownik”), dane osobowe i dostęp znikają.
   */
  async deleteAccount(u: AuthUser, input: DeleteAccountInput, meta: Meta): Promise<void> {
    const key = this.failKey(u.email);
    await this.assertNotLocked(key, meta);
    const [row] = await this.db
      .select({ passwordHash: users.passwordHash, totpEnabledAt: users.totpEnabledAt, role: users.role })
      .from(users)
      .where(and(eq(users.id, u.id), isNull(users.deletedAt)));
    if (!row) throw new NotFoundException('Nie znaleziono konta');
    if (!(await verifyPassword(row.passwordHash, input.password))) {
      await this.recordFail(key);
      throw new BadRequestException({
        detail: 'Nieprawidłowe hasło',
        errors: [{ path: 'password', message: 'Nieprawidłowe hasło' }],
      });
    }
    // Konto pokazowe nie ma drugiego składnika (ADR-026); reset instancji demo przywraca je razem z danymi.
    if (row.totpEnabledAt && !u.demo) {
      if (!input.code && !input.recoveryCode)
        throw new BadRequestException({
          detail: 'Podaj kod z aplikacji uwierzytelniającej albo kod zapasowy',
          errors: [{ path: 'code', message: 'Podaj kod z aplikacji uwierzytelniającej' }],
        });
      const ok = input.code
        ? await this.totp.checkCode(u.id, input.code)
        : await this.totp.useRecoveryCode(this.db, u.id, input.recoveryCode!);
      if (!ok) {
        await this.recordFail(key);
        throw new BadRequestException({
          detail: 'Nieprawidłowy kod',
          errors: [{ path: input.code ? 'code' : 'recoveryCode', message: 'Nieprawidłowy kod' }],
        });
      }
    }
    await this.redis.client.del(key);
    // Losowe hasło, którego nikt nie zna: konto i tak jest zablokowane, a skrót nie zdradza starego hasła.
    const passwordHash = await hashPassword(newToken());
    await this.db.transaction(async (tx) => {
      if (row.role === 'admin') {
        // Ta sama blokada co przy odebraniu roli: równoległe zmiany nie zostawią systemu bez administratora.
        await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
          .for('update');
        const [c] = await tx
          .select({ n: count() })
          .from(users)
          .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, u.id)));
        if (!c?.n)
          throw new ConflictException(
            'Jesteś jedynym administratorem. Nadaj rolę administratora innej osobie, zanim usuniesz konto.',
          );
      }
      const now = new Date();
      await this.sessions.revokeAllForUser(u.id, tx, 'account_deleted');
      await tx.delete(mobileDevices).where(eq(mobileDevices.userId, u.id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, u.id));
      await tx.delete(passwordResets).where(eq(passwordResets.userId, u.id));
      await tx.delete(notifications).where(eq(notifications.recipientId, u.id));
      await tx.delete(savedFilters).where(eq(savedFilters.ownerId, u.id));
      await tx.delete(projectMembers).where(eq(projectMembers.principalId, u.id));
      await tx.delete(emailDeliveries).where(eq(sql`lower(${emailDeliveries.to})`, u.email.toLowerCase()));
      const released = await tx
        .update(agents)
        .set({ ownerId: null, updatedAt: now })
        .where(eq(agents.ownerId, u.id))
        .returning({ id: agents.id });
      await tx
        .update(users)
        .set({
          email: `usuniete-${u.id}@usuniete.invalid`,
          passwordHash,
          status: 'disabled',
          deletedAt: now,
          totpSecretEnc: null,
          totpEnabledAt: null,
          totpLastStep: null,
          demo: false,
          mustChangePassword: false,
          notifyEmail: false,
          emailTypes: null,
          dashboardVisitAt: null,
          dashboardSeenAt: null,
          updatedAt: now,
        })
        .where(eq(users.id, u.id));
      await tx
        .update(principals)
        .set({ displayName: DELETED_USER_NAME, avatarColor: DELETED_USER_COLOR })
        .where(eq(principals.id, u.id));
      await this.audit.record(tx, {
        type: 'user.deleted',
        actorId: u.id,
        objectType: 'user',
        objectId: u.id,
        data: { via: u.mobile ? 'mobile' : 'web', agentsWithoutOwner: released.map((a) => a.id) },
      });
    });
    this.log.log(`auth.account_deleted user=${u.id}`);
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
    assertNotDemo(u, 'zmienić hasła');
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
      await this.sessions.revokeOthers(u.id, sessionRef(u), tx);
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
      await this.sessions.revokeOthers(u.id, sessionRef(u), tx);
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
