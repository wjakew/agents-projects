import { appKeys, type Db, type DbOrTx, mobileDevices, mobileTokens, principals } from '@ap/db';
import {
  type AppKeyDto,
  buildConnectUri,
  type CreateAppKeyInput,
  type CreatedAppKeyDto,
  type RevokeAppKeyInput,
  type RotateAppKeyInput,
} from '@ap/shared';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { iso, isoOrNull } from '../work/common';
import { appKeyStatus, appKeyUsable, hashAppKey, looksLikeAppKey, newAppKey } from './app-keys';

type AppKeyRow = typeof appKeys.$inferSelect;

/** Ostatnie użycie zapisujemy najwyżej raz na minutę na klucz (bez zapisu przy każdym żądaniu). */
const TOUCH_EVERY_MS = 60_000;

@Injectable()
export class AppKeysService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
  ) {}

  private dto(k: AppKeyRow, createdBy: string | null, devices = 0, now = new Date()): AppKeyDto {
    return {
      id: k.id,
      name: k.name,
      prefix: k.prefix,
      status: appKeyStatus(k, now),
      expiresAt: isoOrNull(k.expiresAt),
      graceUntil: isoOrNull(k.graceUntil),
      revokedAt: isoOrNull(k.revokedAt),
      lastUsedAt: isoOrNull(k.lastUsedAt),
      devices,
      rotatedFromId: k.rotatedFromId,
      createdBy,
      createdAt: iso(k.createdAt),
    };
  }

  async list(): Promise<AppKeyDto[]> {
    const rows = await this.db
      .select({ k: appKeys, by: principals.displayName })
      .from(appKeys)
      .leftJoin(principals, eq(principals.id, appKeys.createdBy))
      .orderBy(desc(appKeys.createdAt));
    // Aktywne urządzenia, które ostatnio łączyły się danym kluczem.
    const counts = await this.db
      .select({ id: mobileDevices.appKeyId, n: count() })
      .from(mobileDevices)
      .where(isNull(mobileDevices.revokedAt))
      .groupBy(mobileDevices.appKeyId);
    const byKey = new Map(counts.map((c) => [c.id, c.n]));
    const now = new Date();
    return rows.map((r) => this.dto(r.k, r.by, byKey.get(r.k.id) ?? 0, now));
  }

  private async insert(
    tx: DbOrTx,
    admin: AuthUser,
    name: string,
    expiresAt: Date | null,
    rotatedFrom?: AppKeyRow,
  ): Promise<CreatedAppKeyDto> {
    const { secret, prefix } = newAppKey();
    const [k] = await tx
      .insert(appKeys)
      .values({
        name,
        prefix,
        secretHash: hashAppKey(this.cfg.API_KEY_PEPPER, secret),
        expiresAt,
        rotatedFromId: rotatedFrom?.id ?? null,
        createdBy: admin.id,
      })
      .returning();
    await this.audit.record(tx, {
      type: rotatedFrom ? 'mobile.app_key.rotated' : 'mobile.app_key.created',
      actorId: admin.id,
      objectType: 'app_key',
      objectId: k!.id,
      data: {
        name,
        prefix,
        expiresAt: isoOrNull(expiresAt),
        ...(rotatedFrom
          ? {
              rotatedFromId: rotatedFrom.id,
              rotatedFromPrefix: rotatedFrom.prefix,
              graceUntil: isoOrNull(rotatedFrom.graceUntil),
            }
          : {}),
      },
    });
    return {
      key: this.dto(k!, admin.name),
      secret,
      connectUri: buildConnectUri(this.cfg.WEB_ORIGIN, secret),
    };
  }

  async create(admin: AuthUser, input: CreateAppKeyInput): Promise<CreatedAppKeyDto> {
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now())
      throw new BadRequestException({
        title: 'Nieprawidłowe dane',
        errors: [{ path: 'expiresAt', message: 'Data wygaśnięcia musi być w przyszłości' }],
      });
    return this.db.transaction((tx) => this.insert(tx, admin, input.name, expiresAt));
  }

  /** Klucz, który można jeszcze rotować lub odwołać (nieodwołany, niewygasły, nie w okresie przejściowym). */
  private async activeKey(tx: DbOrTx, id: string): Promise<AppKeyRow> {
    const [k] = await tx
      .select()
      .from(appKeys)
      .where(and(eq(appKeys.id, id), isNull(appKeys.revokedAt)))
      .for('update')
      .limit(1);
    if (!k) throw new NotFoundException('Nie znaleziono aktywnego klucza aplikacji');
    const status = appKeyStatus(k);
    if (status === 'expired') throw new BadRequestException('Ten klucz już wygasł; utwórz nowy');
    if (status === 'grace') throw new BadRequestException('Ten klucz został już zastąpiony nowym');
    return k;
  }

  async rotate(admin: AuthUser, id: string, input: RotateAppKeyInput): Promise<CreatedAppKeyDto> {
    return this.db.transaction(async (tx) => {
      const old = await this.activeKey(tx, id);
      const now = new Date();
      const graceEnd = new Date(now.getTime() + input.graceDays * 86_400_000);
      const [updated] = await tx
        .update(appKeys)
        .set(input.graceDays === 0 ? { revokedAt: now } : { graceUntil: graceEnd })
        .where(eq(appKeys.id, old.id))
        .returning();
      // Nowy klucz dziedziczy nazwę i datę wygaśnięcia (jeśli jeszcze w przyszłości).
      return this.insert(tx, admin, old.name, old.expiresAt, updated!);
    });
  }

  async revoke(admin: AuthUser, id: string, input: RevokeAppKeyInput): Promise<AppKeyDto> {
    return this.db.transaction(async (tx) => {
      const [k] = await tx
        .update(appKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(appKeys.id, id), isNull(appKeys.revokedAt)))
        .returning();
      if (!k) throw new NotFoundException('Nie znaleziono aktywnego klucza aplikacji');
      // Bez revokeDevices urządzenia zostają zalogowane, ale do czasu podania nowego klucza każde żądanie
      // kończy się 401 /problems/app-key-invalid. Z revokeDevices sesje kończą się od razu.
      const revoked = input.revokeDevices
        ? await tx
            .update(mobileDevices)
            .set({ revokedAt: new Date(), revokedReason: 'app_key', apnsToken: null })
            .where(and(eq(mobileDevices.appKeyId, k.id), isNull(mobileDevices.revokedAt)))
            .returning({ id: mobileDevices.id, name: mobileDevices.name, userId: mobileDevices.userId })
        : [];
      if (revoked.length)
        await tx.delete(mobileTokens).where(
          inArray(
            mobileTokens.deviceId,
            revoked.map((d) => d.id),
          ),
        );
      await this.audit.record(tx, {
        type: 'mobile.app_key.revoked',
        actorId: admin.id,
        objectType: 'app_key',
        objectId: k.id,
        data: { name: k.name, prefix: k.prefix, revokeDevices: input.revokeDevices, devices: revoked.length },
      });
      for (const d of revoked)
        await this.audit.record(tx, {
          type: 'mobile.device.revoked',
          actorId: admin.id,
          objectType: 'mobile_device',
          objectId: d.id,
          data: { name: d.name, userId: d.userId, reason: 'app_key', appKeyId: k.id },
        });
      const [by] = k.createdBy
        ? await tx
            .select({ n: principals.displayName })
            .from(principals)
            .where(eq(principals.id, k.createdBy))
        : [];
      return this.dto(k, by?.n ?? null);
    });
  }

  /** Sprawdza klucz z nagłówka X-App-Key; null, gdy brak, zły format, nieznany, odwołany albo wygasły. */
  async validate(secret: string | undefined): Promise<AppKeyRow | null> {
    if (!secret || !looksLikeAppKey(secret)) return null;
    const [k] = await this.db
      .select()
      .from(appKeys)
      .where(eq(appKeys.secretHash, hashAppKey(this.cfg.API_KEY_PEPPER, secret)))
      .limit(1);
    if (!k || !appKeyUsable(appKeyStatus(k))) return null;
    const now = new Date();
    if (!k.lastUsedAt || now.getTime() - k.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await this.db.update(appKeys).set({ lastUsedAt: now }).where(eq(appKeys.id, k.id));
      k.lastUsedAt = now;
    }
    return k;
  }
}
