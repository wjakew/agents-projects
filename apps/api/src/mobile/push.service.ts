import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import {
  type Db,
  type MobilePushPrefsJson,
  mobileDevices,
  mobileSettings,
  notifications,
  pushDeliveries,
} from '@ap/db';
import {
  type ApnsEnvironment,
  MOBILE_LIMITS,
  type NotificationType,
  objectHref,
  type PushCredentialsInput,
  type PushCredentialsStatusDto,
  type PushTestResultDto,
} from '@ap/shared';
import { BadRequestException, Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { Job } from 'bullmq';
import { and, count, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { PUSH_ATTEMPTS, type PushJob, QueuesService } from '../redis/queues.service';
import { ApnsClient, type ApnsCredentials, type ApnsResult, parseP8, providerToken } from './apns';
import { type MobileSettingsRow, MobileSettingsService } from './mobile-settings.service';

/** Krótka nazwa rodzaju powiadomienia (tryb „Tytuł” i zapasowa treść). */
const KIND: Record<NotificationType, string> = {
  mention: 'Wzmianka',
  assigned: 'Przypisanie zadania',
  comment: 'Nowy komentarz',
  proposal: 'Propozycja agenta',
  proposal_decided: 'Decyzja o propozycji',
};
/** Kategorie UNNotificationCategory w aplikacji: jakie akcje pokazać na ekranie blokady. */
export function pushCategory(type: string, objectType: string): string {
  if (type === 'proposal') return 'AP_PROPOSAL';
  if (['task', 'note', 'diagram'].includes(objectType) && type !== 'proposal_decided') return 'AP_REPLY';
  return 'AP_READ';
}

const DAY_MS = 86_400_000;
/** Wysyłka czeka w kolejce dłużej niż to: sweeper dodaje zadanie ponownie. */
const STALE_MS = 2 * 60_000;
/** Historia wysyłek (do diagnostyki) i ważność pushId dla rozszerzenia. */
const KEEP_DAYS = 7;

/** AES-256-GCM z kluczem wyprowadzonym z API_KEY_PEPPER (osobny kontekst HKDF niż sekrety TOTP). */
const boxKey = (pepper: string) => Buffer.from(hkdfSync('sha256', pepper, 'ap-apns', 'apns-p8-v1', 32));
export function sealP8(pepper: string, pem: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', boxKey(pepper), iv);
  const ct = Buffer.concat([c.update(pem, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct]
    .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
    .join('.');
}
export function openP8(pepper: string, sealed: string): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Nieznany format zapisanego klucza APNs');
  const d = createDecipheriv('aes-256-gcm', boxKey(pepper), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/** Czy teraz trwają godziny ciszy urządzenia (w jego strefie czasowej; przedział może przechodzić przez północ). */
export function inQuietHours(q: MobilePushPrefsJson['quietHours'], now = new Date()): boolean {
  if (!q) return false;
  let hm: string;
  try {
    hm = new Intl.DateTimeFormat('en-GB', {
      timeZone: q.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now);
  } catch {
    return false;
  }
  if (q.start === q.end) return false;
  return q.start < q.end ? hm >= q.start && hm < q.end : hm >= q.start || hm < q.end;
}

/**
 * Powiadomienia push przez APNs (ADR-022): dane APNs w panelu, wysyłka z workera po commicie powiadomienia,
 * ponawianie, usuwanie nieważnych tokenów, testowe powiadomienie.
 */
@Injectable()
export class PushService implements OnApplicationShutdown {
  private readonly log = new Logger('Push');
  readonly apns: ApnsClient;

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
    private readonly settings: MobileSettingsService,
    private readonly queues: QueuesService,
  ) {
    this.apns = new ApnsClient(cfg.APNS_ORIGIN);
  }

  onApplicationShutdown() {
    this.apns.close();
  }

  private creds(s: MobileSettingsRow): ApnsCredentials | null {
    if (!s.apnsKeyEnc || !s.apnsKeyId || !s.apnsTeamId || !s.apnsBundleId) return null;
    return {
      keyP8: openP8(this.cfg.API_KEY_PEPPER, s.apnsKeyEnc),
      keyId: s.apnsKeyId,
      teamId: s.apnsTeamId,
      bundleId: s.apnsBundleId,
    };
  }

  // ---------------------------------------------------------------------------------------------------
  // Dane APNs (Administracja → Aplikacja mobilna)

  async status(): Promise<PushCredentialsStatusDto> {
    return MobileSettingsService.pushStatus(await this.settings.row());
  }

  async saveCredentials(admin: AuthUser, input: PushCredentialsInput): Promise<PushCredentialsStatusDto> {
    try {
      parseP8(input.keyP8);
      providerToken(input);
    } catch (e) {
      throw new BadRequestException({
        detail: (e as Error).message,
        errors: [{ path: 'keyP8', message: (e as Error).message }],
      });
    }
    const sealed = sealP8(this.cfg.API_KEY_PEPPER, input.keyP8);
    await this.db.transaction(async (tx) => {
      await this.settings.row(tx);
      await tx
        .update(mobileSettings)
        .set({
          apnsKeyEnc: sealed,
          apnsKeyId: input.keyId,
          apnsTeamId: input.teamId,
          apnsBundleId: input.bundleId,
          apnsUpdatedAt: new Date(),
          apnsLastTestAt: null,
          apnsLastTestOk: null,
          apnsLastError: null,
          updatedBy: admin.id,
        })
        .where(eq(mobileSettings.id, 1));
      // Bez klucza w zdarzeniu: tylko identyfikatory widoczne w Apple Developer.
      await this.audit.record(tx, {
        type: 'mobile.push_credentials.updated',
        actorId: admin.id,
        objectType: 'mobile_settings',
        objectId: '1',
        data: { keyId: input.keyId, teamId: input.teamId, bundleId: input.bundleId },
      });
    });
    this.apns.forgetTokens();
    return this.status();
  }

  async removeCredentials(admin: AuthUser): Promise<PushCredentialsStatusDto> {
    await this.db.transaction(async (tx) => {
      const [s] = await tx
        .update(mobileSettings)
        .set({
          apnsKeyEnc: null,
          apnsKeyId: null,
          apnsTeamId: null,
          apnsBundleId: null,
          apnsUpdatedAt: new Date(),
          apnsLastTestAt: null,
          apnsLastTestOk: null,
          apnsLastError: null,
          updatedBy: admin.id,
        })
        .where(and(eq(mobileSettings.id, 1), isNotNull(mobileSettings.apnsKeyEnc)))
        .returning({ id: mobileSettings.id });
      if (!s) throw new BadRequestException('Dane APNs nie są zapisane');
      await this.audit.record(tx, {
        type: 'mobile.push_credentials.removed',
        actorId: admin.id,
        objectType: 'mobile_settings',
        objectId: '1',
      });
    });
    this.apns.forgetTokens();
    return this.status();
  }

  /** Testowe powiadomienie na urządzenia administratora z włączonym push (bez kolejki, wynik od razu). */
  async test(admin: AuthUser): Promise<PushTestResultDto> {
    const s = await this.settings.row();
    const creds = this.creds(s);
    if (!creds) throw new BadRequestException('Najpierw zapisz dane APNs');
    const devices = await this.db
      .select()
      .from(mobileDevices)
      .where(
        and(
          eq(mobileDevices.userId, admin.id),
          isNull(mobileDevices.revokedAt),
          isNotNull(mobileDevices.apnsToken),
        ),
      );
    if (!devices.length)
      throw new BadRequestException(
        'Nie masz urządzenia z włączonymi powiadomieniami. Zaloguj się w aplikacji i zezwól na powiadomienia.',
      );
    const results: PushTestResultDto['devices'] = [];
    for (const d of devices) {
      const r = await this.apns.send(creds, {
        token: d.apnsToken!,
        environment: (d.apnsEnv as ApnsEnvironment | null) ?? 'production',
        payload: {
          aps: {
            alert: { title: s.name, body: 'Powiadomienia działają. To jest test z panelu administratora.' },
            sound: 'default',
          },
          test: true,
        },
      });
      results.push({ id: d.id, name: d.name, ok: r.ok, error: r.ok ? null : r.reason });
      if (!r.ok && r.dropToken) await this.dropToken(d.id, d.userId, r.reason);
    }
    const failed = results.find((r) => !r.ok);
    const ok = !failed;
    await this.db.transaction(async (tx) => {
      await tx
        .update(mobileSettings)
        .set({ apnsLastTestAt: new Date(), apnsLastTestOk: ok, apnsLastError: failed?.error ?? null })
        .where(eq(mobileSettings.id, 1));
      await this.audit.record(tx, {
        type: 'mobile.push_credentials.tested',
        actorId: admin.id,
        objectType: 'mobile_settings',
        objectId: '1',
        data: { ok, devices: results.length, error: failed?.error ?? null },
      });
    });
    return { status: await this.status(), devices: results };
  }

  // ---------------------------------------------------------------------------------------------------
  // Wysyłka (worker)

  /** Nowe wysyłki z outboxu do kolejki. Wywołuje dispatcher po każdej paczce zdarzeń. */
  async dispatchPending(): Promise<number> {
    const ids = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: pushDeliveries.id })
        .from(pushDeliveries)
        .where(and(eq(pushDeliveries.status, 'pending'), isNull(pushDeliveries.queuedAt)))
        .orderBy(pushDeliveries.createdAt)
        .limit(200)
        .for('update', { skipLocked: true });
      if (!rows.length) return [];
      const list = rows.map((r) => r.id);
      await tx.update(pushDeliveries).set({ queuedAt: new Date() }).where(inArray(pushDeliveries.id, list));
      return list;
    });
    for (const id of ids) await this.queues.enqueuePush(id);
    return ids.length;
  }

  /** Wysyłki, których zadanie zginęło (restart między commitem a kolejką): dodaj ponownie; stare usuń. */
  async sweep(now = new Date()): Promise<number> {
    const stale = await this.db
      .select({ id: pushDeliveries.id })
      .from(pushDeliveries)
      .where(
        and(
          eq(pushDeliveries.status, 'pending'),
          isNotNull(pushDeliveries.queuedAt),
          lt(pushDeliveries.queuedAt, new Date(now.getTime() - STALE_MS)),
        ),
      )
      .limit(500);
    for (const d of stale) await this.queues.enqueuePush(d.id);
    await this.db
      .delete(pushDeliveries)
      .where(lt(pushDeliveries.createdAt, new Date(now.getTime() - KEEP_DAYS * DAY_MS)));
    return stale.length;
  }

  private async finish(id: string, f: Partial<typeof pushDeliveries.$inferInsert>) {
    await this.db.update(pushDeliveries).set(f).where(eq(pushDeliveries.id, id));
  }

  /** Token odrzucony przez Apple (aplikacja usunięta, zły token): push wyłączony na urządzeniu. */
  private async dropToken(deviceId: string, userId: string, reason: string) {
    await this.db.transaction(async (tx) => {
      const done = await tx
        .update(mobileDevices)
        .set({ apnsToken: null, apnsEnv: null })
        .where(and(eq(mobileDevices.id, deviceId), isNotNull(mobileDevices.apnsToken)))
        .returning({ id: mobileDevices.id });
      if (done.length)
        await this.audit.record(tx, {
          type: 'mobile.device.push_disabled',
          actorId: null,
          objectType: 'mobile_device',
          objectId: deviceId,
          data: { userId, reason: `apns:${reason}` },
        });
    });
  }

  /** Zadanie kolejki push: jedna wysyłka do jednego urządzenia. */
  async process(job: Job<PushJob>): Promise<void> {
    const id = job.data.deliveryId;
    const [r] = await this.db
      .select({ p: pushDeliveries, d: mobileDevices, n: notifications })
      .from(pushDeliveries)
      .innerJoin(mobileDevices, eq(mobileDevices.id, pushDeliveries.deviceId))
      .innerJoin(notifications, eq(notifications.id, pushDeliveries.notificationId))
      .where(eq(pushDeliveries.id, id))
      .limit(1);
    if (r?.p.status !== 'pending') return;
    if (r.d.revokedAt || !r.d.apnsToken)
      return this.finish(id, { status: 'skipped', error: 'device-inactive' });
    // Przeczytane w przeglądarce, zanim worker doszedł do wysyłki: nie budzimy telefonu.
    if (r.n.readAt) return this.finish(id, { status: 'skipped', error: 'already-read' });
    const s = await this.settings.row();
    if (!s.enabled) return this.finish(id, { status: 'skipped', error: 'mobile-disabled' });
    const creds = this.creds(s);
    if (!creds) return this.finish(id, { status: 'skipped', error: 'no-credentials' });

    const [unread] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.recipientId, r.n.recipientId), isNull(notifications.readAt)));
    const res = await this.apns.send(creds, {
      token: r.d.apnsToken,
      environment: (r.d.apnsEnv as ApnsEnvironment | null) ?? 'production',
      payload: this.payload(s, r.n, r.p.pushId, r.d.pushPrefs, unread?.n ?? 0),
      apnsId: r.p.id,
      expiration: Math.floor(
        (r.n.createdAt.getTime() + MOBILE_LIMITS.pushContentTtlHours * 3_600_000) / 1000,
      ),
      collapseId: r.n.id,
    });
    await this.finish(id, { attempts: r.p.attempts + 1 });
    await this.afterSend(job, id, r.d, res);
  }

  private async afterSend(
    job: Job<PushJob>,
    id: string,
    d: typeof mobileDevices.$inferSelect,
    res: ApnsResult,
  ): Promise<void> {
    if (res.ok)
      return this.finish(id, { status: 'sent', sentAt: new Date(), apnsId: res.apnsId, error: null });
    if (res.dropToken) {
      await this.dropToken(d.id, d.userId, res.reason);
      return this.finish(id, { status: 'failed', error: res.reason });
    }
    if (res.credentialError) {
      this.apns.forgetTokens();
      this.log.warn(`push.credentials_rejected reason=${res.reason}`);
      await this.db.update(mobileSettings).set({ apnsLastError: res.reason }).where(eq(mobileSettings.id, 1));
      return this.finish(id, { status: 'failed', error: res.reason });
    }
    if (res.retryable && job.attemptsMade + 1 < PUSH_ATTEMPTS) {
      await this.finish(id, { error: res.reason });
      throw new Error(`APNs: ${res.reason}`);
    }
    return this.finish(id, { status: 'failed', error: res.reason });
  }

  /**
   * Treść dla APNs według trybu z zasad. W trybie prywatnym Apple widzi tylko nazwę instancji: prawdziwą
   * treść pobiera Notification Service Extension z GET /mobile/push/:pushId.
   */
  payload(
    s: MobileSettingsRow,
    n: typeof notifications.$inferSelect,
    pushId: string,
    prefs: MobilePushPrefsJson,
    badge: number,
  ): Record<string, unknown> {
    const type = n.type as NotificationType;
    const kind = KIND[type] ?? 'Powiadomienie';
    const alert =
      s.pushContentMode === 'full'
        ? { title: n.title, body: n.excerpt || kind }
        : s.pushContentMode === 'title'
          ? { title: s.name, body: n.objectKey ? `${kind} · ${n.objectKey}` : kind }
          : { title: s.name, body: 'Nowe powiadomienie' };
    const quiet = inQuietHours(prefs.quietHours);
    return {
      aps: {
        alert,
        badge,
        'mutable-content': 1,
        // Grupowanie w Centrum powiadomień; w trybie prywatnym bez klucza obiektu (Apple go nie widzi).
        'thread-id': s.pushContentMode === 'private' ? n.objectType : (n.objectKey ?? n.objectType),
        category: pushCategory(n.type, n.objectType),
        'interruption-level': quiet ? 'passive' : 'active',
        ...(quiet ? {} : { sound: 'default' }),
      },
      pushId,
      notificationId: n.id,
      type: n.type,
      // Ścieżka w aplikacji tylko poza trybem prywatnym (zdradza klucz obiektu).
      ...(s.pushContentMode === 'private' ? {} : { path: objectHref(n.objectType, n.objectKey) }),
    };
  }
}
