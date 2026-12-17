import { type Db, type DbOrTx, recoveryCodes, users } from '@ap/db';
import type { RecoveryCodesDto, TotpSetupDto } from '@ap/shared';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, count, eq, isNull, lt, or } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { type AuthUser, sessionRef } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { RedisService } from '../redis/redis.service';
import { assertNotDemo } from './demo';
import { SessionService } from './session.service';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  hashRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUri,
  verifyTotp,
} from './totp';

/** Czas na zeskanowanie kodu QR i wpisanie pierwszego kodu. */
const SETUP_TTL_S = 15 * 60;
const invalidCode = () =>
  new BadRequestException({
    detail: 'Nieprawidłowy kod. Sprawdź, czy zegar telefonu jest ustawiony automatycznie.',
    errors: [{ path: 'code', message: 'Nieprawidłowy kod' }],
  });

/** Weryfikacja dwuetapowa (TOTP): włączenie, kody zapasowe, sprawdzanie przy logowaniu, reset przez administratora. */
@Injectable()
export class TotpService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly redis: RedisService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  private readonly log = new Logger('Totp');

  private setupKey(userId: string) {
    return `${this.redis.prefix}:totp-setup:${userId}`;
  }

  /** Nowy sekret do zeskanowania. Zapisany (zaszyfrowany) w Redisie do czasu potwierdzenia kodem. */
  async setup(u: AuthUser): Promise<TotpSetupDto> {
    assertNotDemo(u, 'zmieniać weryfikacji dwuetapowej');
    const [row] = await this.db
      .select({ enabled: users.totpEnabledAt })
      .from(users)
      .where(eq(users.id, u.id));
    if (row?.enabled) throw new ConflictException('Weryfikacja dwuetapowa jest już włączona');
    const secret = newTotpSecret();
    await this.redis.client.set(
      this.setupKey(u.id),
      encryptTotpSecret(this.cfg.API_KEY_PEPPER, secret),
      'EX',
      SETUP_TTL_S,
    );
    return { secret, uri: otpauthUri(secret, u.email) };
  }

  /** Potwierdzenie pierwszym kodem: włącza TOTP, wydaje kody zapasowe i kończy inne sesje. */
  async enable(u: AuthUser, code: string): Promise<RecoveryCodesDto> {
    assertNotDemo(u, 'zmieniać weryfikacji dwuetapowej');
    const enc = await this.redis.client.get(this.setupKey(u.id));
    if (!enc) throw new BadRequestException('Konfiguracja wygasła. Zeskanuj nowy kod QR.');
    const step = verifyTotp(decryptTotpSecret(this.cfg.API_KEY_PEPPER, enc), code, null);
    if (step === null) throw invalidCode();
    const codes = newRecoveryCodes();
    await this.db.transaction(async (tx) => {
      const done = await tx
        .update(users)
        .set({ totpSecretEnc: enc, totpEnabledAt: new Date(), totpLastStep: step, updatedAt: new Date() })
        .where(and(eq(users.id, u.id), isNull(users.totpEnabledAt)))
        .returning({ id: users.id });
      if (!done.length) throw new ConflictException('Weryfikacja dwuetapowa jest już włączona');
      await this.replaceCodes(tx, u.id, codes);
      // Ktoś, kto znał samo hasło, traci dostęp z innych urządzeń.
      await this.sessions.revokeOthers(u.id, sessionRef(u), tx);
      await this.audit.record(tx, {
        type: 'auth.totp_enabled',
        actorId: u.id,
        objectType: 'user',
        objectId: u.id,
      });
    });
    await this.redis.client.del(this.setupKey(u.id));
    return { codes };
  }

  /** Nowe kody zapasowe (stare przestają działać); wymaga aktualnego kodu z aplikacji. */
  async regenerateCodes(u: AuthUser, code: string): Promise<RecoveryCodesDto> {
    assertNotDemo(u, 'zmieniać weryfikacji dwuetapowej');
    if (!(await this.checkCode(u.id, code))) throw invalidCode();
    const codes = newRecoveryCodes();
    await this.db.transaction(async (tx) => {
      await this.replaceCodes(tx, u.id, codes);
      await this.audit.record(tx, {
        type: 'auth.recovery_codes_regenerated',
        actorId: u.id,
        objectType: 'user',
        objectId: u.id,
      });
    });
    return { codes };
  }

  /**
   * Sprawdza kod z aplikacji i zapamiętuje jego krok czasu (warunek w UPDATE chroni przed
   * równoległym użyciem tego samego kodu).
   */
  async checkCode(userId: string, code: string): Promise<boolean> {
    const [row] = await this.db
      .select({ enc: users.totpSecretEnc, last: users.totpLastStep })
      .from(users)
      .where(eq(users.id, userId));
    if (!row?.enc) return false;
    const step = verifyTotp(decryptTotpSecret(this.cfg.API_KEY_PEPPER, row.enc), code, row.last);
    if (step === null) return false;
    const r = await this.db
      .update(users)
      .set({ totpLastStep: step })
      .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
      .returning({ id: users.id });
    return r.length > 0;
  }

  /** Zużywa kod zapasowy. Zwraca true, jeśli był ważny. */
  async useRecoveryCode(tx: DbOrTx, userId: string, code: string): Promise<boolean> {
    const r = await tx
      .update(recoveryCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(recoveryCodes.userId, userId),
          eq(recoveryCodes.codeHash, hashRecoveryCode(this.cfg.API_KEY_PEPPER, code)),
          isNull(recoveryCodes.usedAt),
        ),
      )
      .returning({ id: recoveryCodes.id });
    return r.length > 0;
  }

  async codesLeft(userId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: count() })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
    return r?.n ?? 0;
  }

  /**
   * Reset przez administratora (zgubiony telefon i kody): kasuje sekret i kody, kończy sesje.
   * Przy następnym logowaniu użytkownik skonfiguruje TOTP od nowa.
   */
  async adminReset(actor: AuthUser, userId: string): Promise<void> {
    if (actor.id === userId)
      throw new ConflictException(
        'Nie możesz zresetować własnej weryfikacji dwuetapowej. Poproś innego administratora.',
      );
    await this.db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: users.id, enabled: users.totpEnabledAt })
        .from(users)
        .where(eq(users.id, userId))
        .for('update');
      if (!target) throw new NotFoundException('Nie znaleziono użytkownika');
      await tx
        .update(users)
        .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, updatedAt: new Date() })
        .where(eq(users.id, userId));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
      await this.sessions.revokeAllForUser(userId, tx);
      await this.audit.record(tx, {
        type: 'user.totp_reset',
        actorId: actor.id,
        objectType: 'user',
        objectId: userId,
        data: { wasEnabled: !!target.enabled },
      });
    });
    this.log.warn(`auth.totp_reset user=${userId} by=${actor.id}`);
  }

  private async replaceCodes(tx: DbOrTx, userId: string, codes: string[]) {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    await tx
      .insert(recoveryCodes)
      .values(codes.map((c) => ({ userId, codeHash: hashRecoveryCode(this.cfg.API_KEY_PEPPER, c) })));
  }
}
