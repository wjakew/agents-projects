import { type Db, type DbOrTx, mobileSettings } from '@ap/db';
import {
  MOBILE_DEFAULT_NAME,
  type MobilePolicyDto,
  type MobileSettingsDto,
  type PushCredentialsStatusDto,
  type UpdateMobileSettingsInput,
} from '@ap/shared';
import { BadRequestException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { isoOrNull } from '../work/common';

export type MobileSettingsRow = typeof mobileSettings.$inferSelect;

const ROW_ID = 1;

/** Czy aktywny tryb wysyłki push ma dane dostępowe (bez odszyfrowania; ADR-031). */
export function pushActive(
  s: Pick<MobileSettingsRow, 'pushMode' | 'apnsKeyEnc' | 'pushRelayKeyEnc' | 'pushRelayUrl'>,
): boolean {
  return s.pushMode === 'relay' ? !!(s.pushRelayKeyEnc && s.pushRelayUrl) : !!s.apnsKeyEnc;
}

/** Zasady aplikacji mobilnej (jeden wiersz). Brak wiersza = wartości domyślne, zapisywane przy pierwszym odczycie. */
@Injectable()
export class MobileSettingsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async row(tx: DbOrTx = this.db): Promise<MobileSettingsRow> {
    const [r] = await tx.select().from(mobileSettings).where(eq(mobileSettings.id, ROW_ID)).limit(1);
    if (r) return r;
    // Dwa równoległe pierwsze odczyty: drugi insert nic nie robi, oba czytają ten sam wiersz.
    await tx.insert(mobileSettings).values({ id: ROW_ID, name: MOBILE_DEFAULT_NAME }).onConflictDoNothing();
    const [created] = await tx.select().from(mobileSettings).where(eq(mobileSettings.id, ROW_ID)).limit(1);
    return created!;
  }

  static policy(r: MobileSettingsRow): MobilePolicyDto {
    return {
      idleDays: r.idleDays,
      maxDays: r.maxDays,
      requireBiometric: r.requireBiometric,
      requireAttest: r.requireAttest,
      pushContentMode: r.pushContentMode,
      pinnedSpki: r.pinnedSpki,
    };
  }

  /** Stan danych APNs i przekaźnika bez kluczy. */
  static pushStatus(r: MobileSettingsRow): PushCredentialsStatusDto {
    return {
      configured: !!r.apnsKeyEnc,
      keyId: r.apnsKeyId,
      teamId: r.apnsTeamId,
      bundleId: r.apnsBundleId,
      updatedAt: isoOrNull(r.apnsUpdatedAt),
      lastTestAt: isoOrNull(r.apnsLastTestAt),
      lastTestOk: r.apnsLastTestOk,
      lastError: r.apnsLastError,
      mode: r.pushMode,
      active: pushActive(r),
      relay: {
        configured: !!r.pushRelayKeyEnc,
        url: r.pushRelayUrl,
        client: r.pushRelayClient,
        updatedAt: isoOrNull(r.pushRelayUpdatedAt),
      },
    };
  }

  private dto(r: MobileSettingsRow): MobileSettingsDto {
    return {
      instanceId: r.instanceId,
      name: r.name,
      enabled: r.enabled,
      minAppVersion: r.minAppVersion,
      appId: r.appId,
      ...MobileSettingsService.policy(r),
      push: MobileSettingsService.pushStatus(r),
      updatedAt: isoOrNull(r.updatedAt),
    };
  }

  async get(): Promise<MobileSettingsDto> {
    return this.dto(await this.row());
  }

  async update(admin: AuthUser, input: UpdateMobileSettingsInput): Promise<MobileSettingsDto> {
    return this.db.transaction(async (tx) => {
      const before = await this.row(tx);
      const idle = input.idleDays ?? before.idleDays;
      const max = input.maxDays ?? before.maxDays;
      // Schemat sprawdza parę tylko, gdy przyszły obie wartości; tu porównujemy z zapisanymi.
      if (max !== 0 && max < idle)
        throw new BadRequestException({
          title: 'Nieprawidłowe dane',
          errors: [{ path: 'maxDays', message: 'Limit sesji nie może być krótszy niż czas bezczynności' }],
        });
      // App Attest sprawdza identyfikator aplikacji: bez niego żadne urządzenie by się nie zalogowało.
      const appId = input.appId === undefined ? before.appId : input.appId;
      if ((input.requireAttest ?? before.requireAttest) && !appId)
        throw new BadRequestException({
          title: 'Nieprawidłowe dane',
          errors: [{ path: 'appId', message: 'Aby wymagać App Attest, podaj identyfikator aplikacji' }],
        });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const [k, v] of Object.entries(input)) {
        if (v === undefined) continue;
        const prev = before[k as keyof MobileSettingsRow];
        if (JSON.stringify(prev) !== JSON.stringify(v)) changes[k] = { from: prev, to: v };
      }
      if (Object.keys(changes).length === 0) return this.dto(before);
      const [after] = await tx
        .update(mobileSettings)
        .set({ ...input, updatedBy: admin.id, updatedAt: new Date() })
        .where(eq(mobileSettings.id, ROW_ID))
        .returning();
      await this.audit.record(tx, {
        type: 'mobile.settings.updated',
        actorId: admin.id,
        objectType: 'mobile_settings',
        objectId: String(ROW_ID),
        data: { changes },
      });
      return this.dto(after!);
    });
  }
}
