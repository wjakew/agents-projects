import { appKeys, type Db, events, mobileDevices, principals, users } from '@ap/db';
import {
  type AdminMobileDeviceDto,
  type ApnsEnvironment,
  type DevicePreferencesInput,
  type MobileBootstrapDto,
  type MobileDeviceDto,
  NOTIFICATION_TYPES,
  type PushTokenInput,
} from '@ap/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNotNull, isNull, max, ne, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { ProposalsService } from '../collab/proposals.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { APP_VERSION } from '../telemetry';
import { iso, isoOrNull } from '../work/common';
import { NotificationsService } from '../work/notifications.service';
import { MobileAuthService, mobileProblem } from './mobile-auth.service';
import { MobileSettingsService } from './mobile-settings.service';

type DeviceRow = typeof mobileDevices.$inferSelect;

/** Urządzenia aplikacji mobilnej: własne (z aplikacji) i wszystkie (Administracja → Aplikacja mobilna). */
@Injectable()
export class MobileDevicesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly mobileAuth: MobileAuthService,
    private readonly settings: MobileSettingsService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
    private readonly proposals: ProposalsService,
  ) {}

  static dto(d: DeviceRow, currentId?: string): MobileDeviceDto {
    return {
      id: d.id,
      name: d.name,
      model: d.model,
      osVersion: d.osVersion,
      appVersion: d.appVersion,
      current: d.id === currentId,
      push: {
        enabled: !!d.apnsToken,
        environment: (d.apnsEnv as ApnsEnvironment | null) ?? null,
        pushTypes: (d.pushPrefs.pushTypes as MobileDeviceDto['push']['pushTypes'] | undefined) ?? [
          ...NOTIFICATION_TYPES,
        ],
        quietHours: d.pushPrefs.quietHours ?? null,
      },
      attest: (d.attestEnv as MobileDeviceDto['attest']) ?? null,
      lastSeenAt: iso(d.lastSeenAt),
      createdAt: iso(d.createdAt),
    };
  }

  private mobileOnly(u: AuthUser) {
    if (!u.mobile)
      throw mobileProblem(400, 'mobile-only', 'Ten endpoint jest dostępny tylko z aplikacji mobilnej');
    return u.mobile;
  }

  private async current(u: AuthUser): Promise<DeviceRow> {
    const m = this.mobileOnly(u);
    const [d] = await this.db.select().from(mobileDevices).where(eq(mobileDevices.id, m.deviceId)).limit(1);
    if (!d) throw new NotFoundException('Nie znaleziono urządzenia');
    return d;
  }

  async bootstrap(u: AuthUser): Promise<MobileBootstrapDto> {
    const device = await this.current(u);
    const [me, page, pending, seq, s] = await Promise.all([
      this.auth.me(u),
      this.notifications.list(u, { unread: true, limit: 1 }),
      this.proposals.pendingCount(u),
      this.db.select({ v: max(events.seq) }).from(events),
      this.settings.row(),
    ]);
    return {
      me,
      device: MobileDevicesService.dto(device, device.id),
      unreadNotifications: page.unread,
      pendingProposals: pending,
      lastEventSeq: Number(seq[0]?.v ?? 0),
      policy: MobileSettingsService.policy(s),
      server: { version: APP_VERSION, minAppVersion: s.minAppVersion },
    };
  }

  /** Aktywne urządzenia osoby; z aplikacji z oznaczeniem bieżącego. */
  async mine(u: AuthUser): Promise<MobileDeviceDto[]> {
    const rows = await this.db
      .select()
      .from(mobileDevices)
      .where(and(eq(mobileDevices.userId, u.id), isNull(mobileDevices.revokedAt)))
      .orderBy(desc(mobileDevices.lastSeenAt));
    return rows.map((d) => MobileDevicesService.dto(d, u.mobile?.deviceId));
  }

  /** Wylogowanie własnego urządzenia. Inne niż bieżące z aplikacji wymaga step-up. */
  async removeMine(u: AuthUser, id: string): Promise<void> {
    if (u.mobile && u.mobile.deviceId !== id) MobileAuthService.assertFreshAuth(u);
    await this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(mobileDevices)
        .where(and(eq(mobileDevices.id, id), eq(mobileDevices.userId, u.id), isNull(mobileDevices.revokedAt)))
        .limit(1);
      if (!d) throw new NotFoundException('Nie znaleziono urządzenia');
      await this.mobileAuth.revokeDevice(tx, d, u.mobile?.deviceId === id ? 'logout' : 'user', u.id);
    });
  }

  async logoutCurrent(u: AuthUser): Promise<void> {
    const d = await this.current(u);
    await this.db.transaction((tx) => this.mobileAuth.revokeDevice(tx, d, 'logout', u.id));
  }

  /**
   * Token APNs tego urządzenia. Ten sam token na innym urządzeniu (ponowne logowanie na tym samym telefonie)
   * jest tamtemu odbierany: jeden telefon dostaje każde powiadomienie raz.
   */
  async registerPush(u: AuthUser, input: PushTokenInput): Promise<MobileDeviceDto> {
    const d = await this.current(u);
    return this.db.transaction(async (tx) => {
      await tx
        .update(mobileDevices)
        .set({ apnsToken: null, apnsEnv: null })
        .where(and(eq(mobileDevices.apnsToken, input.token), ne(mobileDevices.id, d.id)));
      const [r] = await tx
        .update(mobileDevices)
        .set({ apnsToken: input.token, apnsEnv: input.environment })
        .where(eq(mobileDevices.id, d.id))
        .returning();
      // Ten sam token co poprzednio (aplikacja odświeża go przy każdym starcie): bez zdarzenia.
      if (d.apnsToken !== input.token)
        await this.audit.record(tx, {
          type: 'mobile.device.push_enabled',
          actorId: u.id,
          objectType: 'mobile_device',
          objectId: d.id,
          data: { name: d.name, environment: input.environment },
        });
      return MobileDevicesService.dto(r!, d.id);
    });
  }

  async disablePush(u: AuthUser): Promise<void> {
    const d = await this.current(u);
    if (!d.apnsToken) return;
    await this.db.transaction(async (tx) => {
      await tx
        .update(mobileDevices)
        .set({ apnsToken: null, apnsEnv: null })
        .where(eq(mobileDevices.id, d.id));
      await this.audit.record(tx, {
        type: 'mobile.device.push_disabled',
        actorId: u.id,
        objectType: 'mobile_device',
        objectId: d.id,
        data: { name: d.name, userId: u.id, reason: 'user' },
      });
    });
  }

  /** Nazwa urządzenia, typy powiadomień push i godziny ciszy. */
  async preferences(u: AuthUser, input: DevicePreferencesInput): Promise<MobileDeviceDto> {
    const d = await this.current(u);
    const prefs = {
      ...d.pushPrefs,
      ...(input.pushTypes !== undefined ? { pushTypes: input.pushTypes } : {}),
      ...(input.quietHours !== undefined ? { quietHours: input.quietHours } : {}),
    };
    const [r] = await this.db
      .update(mobileDevices)
      .set({ ...(input.name !== undefined ? { name: input.name } : {}), pushPrefs: prefs })
      .where(eq(mobileDevices.id, d.id))
      .returning();
    return MobileDevicesService.dto(r!, d.id);
  }

  // ---------------------------------------------------------------------------------------------------
  // Administracja

  async adminList(q: {
    userId?: string;
    appKeyId?: string;
    status?: 'active' | 'revoked' | 'all';
  }): Promise<AdminMobileDeviceDto[]> {
    const where: (SQL | undefined)[] = [
      q.userId ? eq(mobileDevices.userId, q.userId) : undefined,
      q.appKeyId ? eq(mobileDevices.appKeyId, q.appKeyId) : undefined,
      q.status === 'all'
        ? undefined
        : q.status === 'revoked'
          ? isNotNull(mobileDevices.revokedAt)
          : isNull(mobileDevices.revokedAt),
    ];
    const rows = await this.db
      .select({
        d: mobileDevices,
        userName: principals.displayName,
        email: users.email,
        keyName: appKeys.name,
        keyPrefix: appKeys.prefix,
      })
      .from(mobileDevices)
      .innerJoin(users, eq(users.id, mobileDevices.userId))
      .innerJoin(principals, eq(principals.id, users.id))
      .leftJoin(appKeys, eq(appKeys.id, mobileDevices.appKeyId))
      .where(and(...where))
      .orderBy(desc(mobileDevices.lastSeenAt))
      .limit(500);
    return rows.map((r) => {
      const { current: _, ...dto } = MobileDevicesService.dto(r.d);
      return {
        ...dto,
        user: { id: r.d.userId, name: r.userName, email: r.email },
        appKey: { id: r.d.appKeyId ?? '', name: r.keyName ?? 'Usunięty klucz', prefix: r.keyPrefix ?? '' },
        revokedAt: isoOrNull(r.d.revokedAt),
        lastIp: r.d.lastIp,
      };
    });
  }

  async adminRevoke(admin: AuthUser, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(mobileDevices).where(eq(mobileDevices.id, id)).limit(1);
      if (!d) throw new NotFoundException('Nie znaleziono urządzenia');
      if (d.revokedAt) throw new BadRequestException('To urządzenie jest już wylogowane');
      await this.mobileAuth.revokeDevice(tx, d, 'admin', admin.id);
    });
  }
}
