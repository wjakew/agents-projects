import { appKeys, type Db, type DbOrTx, mobileDevices, mobileTokens, principals, users } from '@ap/db';
import {
  compareAppVersions,
  MOBILE_LIMITS,
  MOBILE_PREFIXES,
  type MobileAttestChallengeDto,
  type MobileDeviceInfo,
  type MobileLoginInput,
  type MobileLoginResultDto,
  type MobileLoginTotpInput,
  type MobileStepUpDto,
  type MobileTokensDto,
  parseAppVersionHeader,
} from '@ap/shared';
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { accountSetup, isDemo } from '../auth/demo';
import { hashToken, newToken } from '../common/crypto';
import { type AuthUser, clientMeta } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { RedisService } from '../redis/redis.service';
import { iso } from '../work/common';
import { AttestError, attestClientDataHash, verifyAttestation } from './app-attest';
import { AppKeysService } from './app-keys.service';
import { DpopError, type DpopProof, jwkThumbprint, verifyDpopProof } from './dpop';
import { type MobileSettingsRow, MobileSettingsService } from './mobile-settings.service';

export const APP_KEY_HEADER = 'x-app-key';
export const APP_VERSION_HEADER = 'x-app-version';
export const DPOP_HEADER = 'dpop';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ostatnią aktywność urządzenia zapisujemy najwyżej co 5 minut. */
const TOUCH_EVERY_MS = 5 * 60_000;
/**
 * Ponowne użycie refresh tokenu z kluczem tego samego urządzenia w ciągu kilku sekund to zwykle ponowienie
 * żądania po zerwanym połączeniu, nie kradzież: odmawiamy bez odwoływania urządzenia.
 */
const RETRY_WINDOW_MS = 30_000;

/** Błąd z typem RFC 9457, po którym aplikacja wie, co zrobić (nowy klucz, logowanie, step-up…). */
export function mobileProblem(
  status: number,
  type: string,
  detail: string,
  ext: Record<string, unknown> = {},
) {
  return new HttpException({ detail, extensions: { type: `/problems/${type}`, ...ext } }, status);
}

export const sessionExpired = (detail = 'Sesja wygasła. Zaloguj się ponownie.') =>
  mobileProblem(401, 'session-expired', detail);

export function isMobileAccessToken(token: string | null): token is string {
  return !!token && token.startsWith(MOBILE_PREFIXES.access);
}

type DeviceRow = typeof mobileDevices.$inferSelect;
type Meta = { ip: string | null; userAgent: string | null };
/** Dane z pierwszego kroku logowania zapisane w bilecie TOTP. */
type Attested = { keyId: string; env: 'production' | 'development' };
type MobileTicket = { channel: 'mobile'; jkt: string; device: MobileDeviceInfo; attest: Attested | null };
const ATTEST_CHALLENGE_SEC = 300;

/**
 * Sesje aplikacji mobilnej (ADR-022): logowanie z TOTP, tokeny związane z kluczem urządzenia (DPoP),
 * rotacja refresh tokenu z wykrywaniem ponownego użycia, step-up i walidacja access tokenu dla AuthGuard.
 */
@Injectable()
export class MobileAuthService {
  private readonly log = new Logger('Mobile');

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly redis: RedisService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly settings: MobileSettingsService,
    private readonly keys: AppKeysService,
  ) {}

  // ---------------------------------------------------------------------------------------------------
  // Bramka: włączona aplikacja, wersja, klucz aplikacji

  /** 426 z typem /problems/app-outdated, gdy aplikacja podała wersję niższą niż minimalna. */
  static assertAppVersion(req: Request, s: MobileSettingsRow): string | null {
    const v = parseAppVersionHeader(req.get(APP_VERSION_HEADER));
    if (v && compareAppVersions(v.version, s.minAppVersion) < 0)
      throw new HttpException(
        {
          detail: `Ta wersja aplikacji (${v.version}) nie jest już obsługiwana. Zaktualizuj aplikację do wersji ${s.minAppVersion} lub nowszej.`,
          extensions: { type: '/problems/app-outdated', minAppVersion: s.minAppVersion },
        },
        426,
      );
    return v?.version ?? null;
  }

  /** Każde żądanie aplikacji: włączona aplikacja mobilna, obsługiwana wersja i ważny klucz aplikacji. */
  async gate(req: Request) {
    const settings = await this.settings.row();
    if (!settings.enabled)
      throw mobileProblem(403, 'mobile-disabled', 'Aplikacja mobilna jest wyłączona na tym serwerze');
    const appVersion = MobileAuthService.assertAppVersion(req, settings);
    const key = await this.keys.validate(req.get(APP_KEY_HEADER));
    if (!key) {
      // Bez sekretu w logu: tylko to, czy nagłówek w ogóle był.
      this.log.warn(`mobile.app_key_rejected ip=${req.ip} header=${req.get(APP_KEY_HEADER) ? 'yes' : 'no'}`);
      throw mobileProblem(401, 'app-key-invalid', 'Nieprawidłowy, wygasły lub odwołany klucz aplikacji');
    }
    return { settings, key, appVersion };
  }

  // ---------------------------------------------------------------------------------------------------
  // DPoP

  /** Adres, który aplikacja podpisuje w `htu`: adres serwera (WEB_ORIGIN) i ścieżka żądania. */
  private htu(req: Request) {
    return `${this.cfg.WEB_ORIGIN}${req.originalUrl.split('?')[0]}`;
  }

  /** Sprawdza dowód DPoP i zużywa jego jti (każdy dowód działa raz). */
  async proof(req: Request, accessToken?: string): Promise<DpopProof> {
    let p: DpopProof;
    try {
      p = verifyDpopProof(req.get(DPOP_HEADER), { method: req.method, htu: this.htu(req), accessToken });
    } catch (e) {
      if (e instanceof DpopError) throw mobileProblem(401, 'dpop-invalid', e.message);
      throw e;
    }
    const fresh = await this.redis.client.set(
      this.redis.key('dpop', p.jkt, hashToken(p.jti)),
      '1',
      'EX',
      MOBILE_LIMITS.dpopSkewSec * 2 + 5,
      'NX',
    );
    if (!fresh) throw mobileProblem(401, 'dpop-invalid', 'Dowód DPoP został już użyty');
    return p;
  }

  // ---------------------------------------------------------------------------------------------------
  // Logowanie

  /** Jednorazowe wyzwanie App Attest (5 minut) dla klucza aplikacji. */
  async attestChallenge(req: Request): Promise<MobileAttestChallengeDto> {
    const { settings } = await this.gate(req);
    if (!settings.appId)
      throw mobileProblem(404, 'attestation-unavailable', 'Ten serwer nie sprawdza App Attest');
    const challenge = newToken();
    await this.redis.client.set(this.redis.key('attest', challenge), '1', 'EX', ATTEST_CHALLENGE_SEC);
    return { challenge, expiresIn: ATTEST_CHALLENGE_SEC };
  }

  /**
   * App Attest przy logowaniu: wymagany, gdy zasady tak mówią; podany dobrowolnie też musi być prawdziwy.
   * Poświadczenie wiąże klucz DPoP (jkt) z oryginalną aplikacją; klucz DPoP nie opuszcza Secure Enclave,
   * więc kolejne żądania podpisane tym kluczem pochodzą z tej samej instalacji.
   */
  private async attest(
    s: MobileSettingsRow,
    input: MobileLoginInput['attestation'],
    jkt: string,
    req: Request,
  ) {
    if (!s.appId) return null;
    if (!input) {
      if (!s.requireAttest) return null;
      throw mobileProblem(
        403,
        'attestation-required',
        'Ten serwer wymaga potwierdzenia, że to oryginalna aplikacja (App Attest). Zaktualizuj aplikację albo użyj urządzenia, które obsługuje App Attest.',
      );
    }
    const fail = (why: string) => {
      this.log.warn(`mobile.attest_failed ip=${req.ip} reason=${why}`);
      return mobileProblem(
        403,
        'attestation-invalid',
        `Nie udało się potwierdzić oryginalnej aplikacji: ${why}`,
      );
    };
    const fresh = await this.redis.client.getdel(this.redis.key('attest', input.challenge));
    if (!fresh) throw fail('wyzwanie wygasło albo zostało użyte, pobierz nowe');
    let r: Attested;
    try {
      r = verifyAttestation({
        attestation: input.attestation,
        keyId: input.keyId,
        clientDataHash: attestClientDataHash(input.challenge, jkt),
        appId: s.appId,
        rootPem: this.cfg.APP_ATTEST_ROOT_PEM,
      });
    } catch (e) {
      if (e instanceof AttestError) throw fail(e.message.toLowerCase());
      throw e;
    }
    // Apple pozwala poświadczyć klucz tylko raz: ten sam keyId drugi raz to kopia cudzego poświadczenia.
    const [used] = await this.db
      .select({ id: mobileDevices.id })
      .from(mobileDevices)
      .where(eq(mobileDevices.attestKeyId, r.keyId))
      .limit(1);
    if (used) throw fail('klucz App Attest został już użyty');
    return { keyId: r.keyId, env: r.env };
  }

  async login(req: Request, input: MobileLoginInput): Promise<MobileLoginResultDto> {
    const { settings, key } = await this.gate(req);
    const p = await this.proof(req);
    const jkt = jwkThumbprint(input.dpopJwk);
    if (p.jkt !== jkt)
      throw mobileProblem(401, 'dpop-invalid', 'Dowód DPoP podpisano innym kluczem niż podany');
    const meta = clientMeta(req);
    // Hasło dopiero po App Attest: bez oryginalnej aplikacji nie da się nawet sprawdzać haseł.
    const attest = await this.attest(settings, input.attestation, jkt, req);
    const user = await this.auth.checkPassword(input.email, input.password, meta);
    if (user.totpEnabled && !user.demo) {
      const extra: MobileTicket = { channel: 'mobile', jkt, device: input.device, attest };
      const t = await this.auth.issueMfaTicket(user.id, input.email, extra, MOBILE_PREFIXES.mfaTicket);
      return { status: 'totp_required', mfaTicket: t.ticket, expiresIn: t.expiresIn };
    }
    // Konto bez TOTP: tokeny działają tylko na konfigurację konta (hasło, włączenie TOTP).
    await user.clearFails();
    return this.startDevice(user.id, input.device, jkt, key.id, settings, meta, 'password', attest);
  }

  async loginTotp(req: Request, input: MobileLoginTotpInput): Promise<MobileLoginResultDto> {
    const { settings, key } = await this.gate(req);
    const p = await this.proof(req);
    const meta = clientMeta(req);
    const { mfaTicket, ...second } = input;
    const r = await this.auth.verifyMfa(mfaTicket, second as never, meta, (extra) => {
      const t = extra as MobileTicket | null;
      if (t?.channel !== 'mobile') throw sessionExpired('Logowanie wygasło. Podaj e-mail i hasło ponownie.');
      if (t.jkt !== p.jkt)
        throw mobileProblem(
          401,
          'dpop-invalid',
          'Drugi krok logowania musi przyjść z tego samego urządzenia',
        );
    });
    const t = r.extra as MobileTicket;
    // Zasady zmienione między krokami logowania: bilet bez App Attest już nie wystarczy.
    if (settings.requireAttest && !t.attest) throw sessionExpired('Logowanie wygasło. Zaloguj się ponownie.');
    return this.startDevice(r.userId, t.device, t.jkt, key.id, settings, meta, r.method, t.attest ?? null);
  }

  /** Nowe urządzenie (sesja) po udanym logowaniu: tokeny, zdarzenia auth.login i mobile.device.registered. */
  private async startDevice(
    userId: string,
    device: MobileDeviceInfo,
    jkt: string,
    appKeyId: string,
    settings: MobileSettingsRow,
    meta: Meta,
    method: 'password' | 'totp' | 'recovery',
    attest: Attested | null,
  ): Promise<MobileLoginResultDto> {
    return this.db.transaction(async (tx) => {
      const now = new Date();
      const [d] = await tx
        .insert(mobileDevices)
        .values({
          userId,
          appKeyId,
          name: device.name,
          model: device.model,
          osVersion: device.osVersion,
          appVersion: device.appVersion,
          dpopJkt: jkt,
          attestKeyId: attest?.keyId ?? null,
          attestEnv: attest?.env ?? null,
          authTime: now,
          lastSeenAt: now,
          lastIp: meta.ip,
        })
        .returning();
      const tokens = await this.issue(tx, d!, settings, now);
      const [u] = await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, userId)).returning({
        must: users.mustChangePassword,
        totp: users.totpEnabledAt,
        demo: users.demo,
        role: users.role,
      });
      const demo = !!u && isDemo(this.cfg, u);
      const via = { via: 'mobile', deviceId: d!.id, appVersion: device.appVersion };
      await this.audit.record(tx, {
        type: 'auth.login',
        actorId: userId,
        objectType: 'user',
        objectId: userId,
        data: { ip: meta.ip, method, ...via, ...(demo ? { demo: true } : {}) },
      });
      await this.audit.record(tx, {
        type: 'mobile.device.registered',
        actorId: userId,
        objectType: 'mobile_device',
        objectId: d!.id,
        data: {
          name: device.name,
          model: device.model,
          osVersion: device.osVersion,
          appKeyId,
          attest: attest?.env ?? null,
          ...via,
        },
      });
      const setup = accountSetup(!!u?.must, !!u?.totp, demo);
      return setup ? { ...tokens, status: 'setup_required', setup } : tokens;
    });
  }

  /** Koniec sesji urządzenia według bieżących zasad: bezczynność i bezwzględny limit od zalogowania. */
  private sessionEnd(d: Pick<DeviceRow, 'lastSeenAt' | 'createdAt'>, s: MobileSettingsRow, now = new Date()) {
    const idle = Math.max(d.lastSeenAt.getTime(), now.getTime()) + s.idleDays * DAY_MS;
    const absolute = s.maxDays > 0 ? d.createdAt.getTime() + s.maxDays * DAY_MS : null;
    return { refreshUntil: new Date(absolute ? Math.min(idle, absolute) : idle), absolute };
  }

  private async issue(tx: DbOrTx, d: DeviceRow, s: MobileSettingsRow, now: Date): Promise<MobileTokensDto> {
    const access = `${MOBILE_PREFIXES.access}${newToken()}`;
    const refresh = `${MOBILE_PREFIXES.refresh}${newToken()}`;
    const { refreshUntil, absolute } = this.sessionEnd(d, s, now);
    await tx.insert(mobileTokens).values([
      {
        deviceId: d.id,
        kind: 'access',
        tokenHash: hashToken(access),
        expiresAt: new Date(
          Math.min(now.getTime() + MOBILE_LIMITS.accessTtlSec * 1000, refreshUntil.getTime()),
        ),
      },
      { deviceId: d.id, kind: 'refresh', tokenHash: hashToken(refresh), expiresAt: refreshUntil },
    ]);
    return {
      status: 'ok',
      accessToken: access,
      accessExpiresIn: MOBILE_LIMITS.accessTtlSec,
      refreshToken: refresh,
      refreshExpiresAt: iso(refreshUntil),
      sessionExpiresAt: absolute ? new Date(absolute).toISOString() : null,
      device: { id: d.id, name: d.name },
    };
  }

  // ---------------------------------------------------------------------------------------------------
  // Odświeżanie

  async refresh(req: Request, refreshToken: string): Promise<MobileTokensDto> {
    const { settings, key, appVersion } = await this.gate(req);
    const p = await this.proof(req);
    const meta = clientMeta(req);
    const outcome = await this.db.transaction(async (tx) => {
      const now = new Date();
      const [row] = await tx
        .select({ t: mobileTokens, d: mobileDevices, status: users.status })
        .from(mobileTokens)
        .innerJoin(mobileDevices, eq(mobileDevices.id, mobileTokens.deviceId))
        .innerJoin(users, eq(users.id, mobileDevices.userId))
        .where(and(eq(mobileTokens.tokenHash, hashToken(refreshToken)), eq(mobileTokens.kind, 'refresh')))
        .for('update', { of: mobileDevices })
        .limit(1);
      if (!row || row.d.revokedAt || row.status !== 'active') return { error: sessionExpired() };
      // Token związany z kluczem urządzenia: obcy klucz to nie ponowienie, tylko próba użycia skradzionego.
      if (row.d.dpopJkt !== p.jkt) {
        this.log.warn(`mobile.refresh_dpop_mismatch device=${row.d.id} ip=${meta.ip ?? '-'}`);
        return {
          error: mobileProblem(401, 'dpop-invalid', 'Dowód DPoP podpisano kluczem innego urządzenia'),
        };
      }
      if (row.t.usedAt) {
        if (now.getTime() - row.t.usedAt.getTime() < RETRY_WINDOW_MS)
          return { error: sessionExpired('Ten token odświeżania został już użyty. Użyj najnowszego.') };
        await this.revokeDevice(tx, row.d, 'reuse', row.d.userId, { ip: meta.ip });
        await this.audit.record(tx, {
          type: 'mobile.session.reuse_detected',
          actorId: row.d.userId,
          objectType: 'mobile_device',
          objectId: row.d.id,
          data: {
            ip: meta.ip,
            via: 'mobile',
            deviceId: row.d.id,
            appVersion: appVersion ?? row.d.appVersion,
          },
        });
        this.log.warn(`mobile.refresh_reuse device=${row.d.id} ip=${meta.ip ?? '-'}`);
        return {
          error: sessionExpired('Sesja tego urządzenia została zakończona ze względów bezpieczeństwa.'),
        };
      }
      const { refreshUntil } = this.sessionEnd(row.d, settings, row.d.lastSeenAt);
      if (row.t.expiresAt <= now || refreshUntil <= now) return { error: sessionExpired() };
      await tx.update(mobileTokens).set({ usedAt: now }).where(eq(mobileTokens.id, row.t.id));
      // Porządki: wygasłe tokeny urządzenia (zużyte refresh zostają do wygaśnięcia, do wykrywania kradzieży).
      await tx
        .delete(mobileTokens)
        .where(and(eq(mobileTokens.deviceId, row.d.id), lt(mobileTokens.expiresAt, now)));
      const [d] = await tx
        .update(mobileDevices)
        .set({
          lastSeenAt: now,
          lastIp: meta.ip,
          appKeyId: key.id,
          ...(appVersion ? { appVersion } : {}),
        })
        .where(eq(mobileDevices.id, row.d.id))
        .returning();
      return { tokens: await this.issue(tx, d!, settings, now) };
    });
    if ('error' in outcome) throw outcome.error;
    return outcome.tokens;
  }

  // ---------------------------------------------------------------------------------------------------
  // Walidacja access tokenu (AuthGuard)

  /**
   * Osoba i urządzenie dla access tokenu ap_mat_. Sprawdza bramkę (klucz, wersja), token, urządzenie,
   * konto i zasady sesji; dowód DPoP, gdy jest w nagłówku albo wymaga go endpoint.
   */
  async authenticate(req: Request, token: string, requireDpop: boolean): Promise<AuthUser> {
    const { settings, key, appVersion } = await this.gate(req);
    const now = new Date();
    const [row] = await this.db
      .select({
        d: mobileDevices,
        email: users.email,
        role: users.role,
        mustChangePassword: users.mustChangePassword,
        totpEnabledAt: users.totpEnabledAt,
        demoFlag: users.demo,
        name: principals.displayName,
        avatarColor: principals.avatarColor,
      })
      .from(mobileTokens)
      .innerJoin(mobileDevices, eq(mobileDevices.id, mobileTokens.deviceId))
      .innerJoin(users, eq(users.id, mobileDevices.userId))
      .innerJoin(principals, eq(principals.id, users.id))
      .where(
        and(
          eq(mobileTokens.tokenHash, hashToken(token)),
          eq(mobileTokens.kind, 'access'),
          gt(mobileTokens.expiresAt, now),
          isNull(mobileDevices.revokedAt),
          eq(users.status, 'active'),
        ),
      )
      .limit(1);
    if (!row) throw sessionExpired('Token wygasł. Odśwież sesję.');
    const d = row.d;
    if (this.sessionEnd(d, settings, d.lastSeenAt).refreshUntil <= now) throw sessionExpired();
    if (requireDpop || req.get(DPOP_HEADER)) {
      const p = await this.proof(req, token);
      if (p.jkt !== d.dpopJkt)
        throw mobileProblem(401, 'dpop-invalid', 'Dowód DPoP podpisano kluczem innego urządzenia');
    }
    if (now.getTime() - d.lastSeenAt.getTime() > TOUCH_EVERY_MS || d.appKeyId !== key.id) {
      await this.db
        .update(mobileDevices)
        .set({
          lastSeenAt: now,
          lastIp: req.ip ?? null,
          appKeyId: key.id,
          ...(appVersion ? { appVersion } : {}),
        })
        .where(eq(mobileDevices.id, d.id));
    }
    const demo = isDemo(this.cfg, { demo: row.demoFlag, role: row.role });
    const setup = accountSetup(row.mustChangePassword, !!row.totpEnabledAt, demo);
    return {
      kind: 'user',
      id: d.userId,
      email: row.email,
      role: row.role,
      name: row.name,
      avatarColor: row.avatarColor,
      sessionId: d.id,
      setup,
      demo,
      mobile: {
        deviceId: d.id,
        appVersion: appVersion ?? d.appVersion,
        authTime: d.authTime,
        jkt: d.dpopJkt,
      },
    };
  }

  /** Operacja wrażliwa z aplikacji: kod TOTP potwierdzony w ciągu ostatnich 10 minut. */
  static assertFreshAuth(u: AuthUser) {
    // Konto pokazowe nie ma TOTP, więc nie ma czym potwierdzić (ADR-026); zmiany hasła i TOTP są dla niego zablokowane.
    if (!u.mobile || u.demo) return;
    if (Date.now() - u.mobile.authTime.getTime() > MOBILE_LIMITS.stepUpMaxAgeSec * 1000)
      throw mobileProblem(
        401,
        'step-up-required',
        'Ta operacja wymaga potwierdzenia kodem z aplikacji uwierzytelniającej.',
        { maxAgeSec: MOBILE_LIMITS.stepUpMaxAgeSec },
      );
  }

  /** Czy urządzenie nadal może trzymać otwarty strumień zdarzeń (bez sprawdzania 15-minutowego tokenu). */
  async deviceActive(deviceId: string): Promise<boolean> {
    const settings = await this.settings.row();
    if (!settings.enabled) return false;
    const [d] = await this.db
      .select({ d: mobileDevices, status: users.status, keyRevoked: appKeys.revokedAt })
      .from(mobileDevices)
      .innerJoin(users, eq(users.id, mobileDevices.userId))
      .leftJoin(appKeys, eq(appKeys.id, mobileDevices.appKeyId))
      .where(eq(mobileDevices.id, deviceId))
      .limit(1);
    if (!d || d.d.revokedAt || d.status !== 'active' || d.keyRevoked) return false;
    return this.sessionEnd(d.d, settings, d.d.lastSeenAt).refreshUntil > new Date();
  }

  // ---------------------------------------------------------------------------------------------------
  // Step-up i wylogowanie

  async stepUp(u: AuthUser, req: Request, code: string): Promise<MobileStepUpDto> {
    if (!u.mobile)
      throw mobileProblem(400, 'mobile-only', 'Potwierdzenie kodem dotyczy tylko aplikacji mobilnej');
    await this.auth.confirmTotp(u, code, clientMeta(req));
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx.update(mobileDevices).set({ authTime: now }).where(eq(mobileDevices.id, u.mobile!.deviceId));
      await this.audit.record(tx, {
        type: 'mobile.session.step_up',
        actorId: u.id,
        objectType: 'mobile_device',
        objectId: u.mobile!.deviceId,
        data: { ip: req.ip ?? null },
      });
    });
    return { validUntil: new Date(now.getTime() + MOBILE_LIMITS.stepUpMaxAgeSec * 1000).toISOString() };
  }

  /**
   * Odwołuje urządzenie: koniec sesji, tokeny i token push usunięte, zdarzenie mobile.device.revoked.
   * `actorId` to osoba wylogowująca (właściciel albo administrator).
   */
  async revokeDevice(
    tx: DbOrTx,
    d: Pick<DeviceRow, 'id' | 'userId' | 'name'>,
    reason: string,
    actorId: string,
    data: Record<string, unknown> = {},
  ): Promise<boolean> {
    const done = await tx
      .update(mobileDevices)
      .set({ revokedAt: new Date(), revokedReason: reason, apnsToken: null })
      .where(and(eq(mobileDevices.id, d.id), isNull(mobileDevices.revokedAt)))
      .returning({ id: mobileDevices.id });
    await tx.delete(mobileTokens).where(eq(mobileTokens.deviceId, d.id));
    if (!done.length) return false;
    await this.audit.record(tx, {
      type: 'mobile.device.revoked',
      actorId,
      objectType: 'mobile_device',
      objectId: d.id,
      data: { name: d.name, userId: d.userId, reason, ...data },
    });
    return true;
  }
}
