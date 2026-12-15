import { type Db, type DbOrTx, notificationPolicy } from '@ap/db';
import {
  DEFAULT_NOTIFICATION_CHANNELS,
  type EmailPreferenceDto,
  NOTIFICATION_TYPES,
  type NotificationChannels,
  type NotificationPolicyDto,
  type NotificationType,
  type UpdateNotificationPolicyInput,
} from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { isoOrNull } from '../work/common';

type PolicyRow = typeof notificationPolicy.$inferSelect;
const ROW_ID = 1;

/** Zasady z bazy (lub domyślne): w transakcji, bo korzysta z nich outbox push przy tworzeniu powiadomień. */
export async function loadPolicy(tx: DbOrTx): Promise<PolicyRow> {
  const [r] = await tx.select().from(notificationPolicy).where(eq(notificationPolicy.id, ROW_ID)).limit(1);
  if (r) return r;
  await tx.insert(notificationPolicy).values({ id: ROW_ID }).onConflictDoNothing();
  const [created] = await tx
    .select()
    .from(notificationPolicy)
    .where(eq(notificationPolicy.id, ROW_ID))
    .limit(1);
  return created!;
}

export function channelsOf(r: Pick<PolicyRow, 'channels'>): NotificationChannels {
  const out = { ...DEFAULT_NOTIFICATION_CHANNELS };
  for (const t of NOTIFICATION_TYPES) {
    const c = r.channels[t];
    if (c) out[t] = { email: !!c.email, push: !!c.push, locked: !!c.locked };
  }
  return out;
}

/**
 * Czy osoba dostaje e-mail o tym typie. Typ obowiązkowy: według organizacji, także przy wyłączonych e-mailach.
 * Inaczej: główny przełącznik osoby i jej wybór typów (null = domyślne organizacji).
 */
export function emailAllowed(
  ch: NotificationChannels,
  user: { notifyEmail: boolean; emailTypes: string[] | null },
  type: string,
): boolean {
  const rule = ch[type as NotificationType];
  if (!rule) return false;
  if (rule.locked) return rule.email;
  if (!user.notifyEmail) return false;
  return user.emailTypes ? user.emailTypes.includes(type) : rule.email;
}

/** Czy wysłać push na urządzenie. Typ obowiązkowy: według organizacji; inaczej wybór na urządzeniu albo domyślne. */
export function pushAllowed(
  ch: NotificationChannels,
  deviceTypes: string[] | undefined,
  type: string,
): boolean {
  const rule = ch[type as NotificationType];
  if (!rule) return false;
  if (rule.locked) return rule.push;
  return deviceTypes ? deviceTypes.includes(type) : rule.push;
}

/** Zasady powiadomień organizacji: kanały dla typów, opóźnienie e-maila zbiorczego, godziny ciszy. */
@Injectable()
export class NotificationPolicyService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  row(tx: DbOrTx = this.db) {
    return loadPolicy(tx);
  }

  dto(r: PolicyRow): NotificationPolicyDto {
    return {
      channels: channelsOf(r),
      digestDelayMin: r.digestDelayMin,
      quietHours: r.quietStart && r.quietEnd ? { start: r.quietStart, end: r.quietEnd } : null,
      timeZone: r.timeZone,
      updatedAt: isoOrNull(r.updatedAt),
    };
  }

  async get(): Promise<NotificationPolicyDto> {
    return this.dto(await this.row());
  }

  async update(admin: AuthUser, input: UpdateNotificationPolicyInput): Promise<NotificationPolicyDto> {
    return this.db.transaction(async (tx) => {
      const before = this.dto(await this.row(tx));
      const set: Partial<typeof notificationPolicy.$inferInsert> = {};
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (input.channels && JSON.stringify(input.channels) !== JSON.stringify(before.channels)) {
        set.channels = input.channels;
        changes.channels = { from: before.channels, to: input.channels };
      }
      if (input.digestDelayMin !== undefined && input.digestDelayMin !== before.digestDelayMin) {
        set.digestDelayMin = input.digestDelayMin;
        changes.digestDelayMin = { from: before.digestDelayMin, to: input.digestDelayMin };
      }
      if (
        input.quietHours !== undefined &&
        JSON.stringify(input.quietHours) !== JSON.stringify(before.quietHours)
      ) {
        set.quietStart = input.quietHours?.start ?? null;
        set.quietEnd = input.quietHours?.end ?? null;
        changes.quietHours = { from: before.quietHours, to: input.quietHours };
      }
      if (!Object.keys(changes).length) return before;
      const [after] = await tx
        .update(notificationPolicy)
        .set({ ...set, updatedBy: admin.id, updatedAt: new Date() })
        .where(eq(notificationPolicy.id, ROW_ID))
        .returning();
      await this.audit.record(tx, {
        type: 'notification_policy.updated',
        actorId: admin.id,
        objectType: 'notification_policy',
        objectId: String(ROW_ID),
        data: { changes },
      });
      return this.dto(after!);
    });
  }

  /** Typy e-mail osoby z informacją, czy są obowiązkowe (dzwonek powiadomień). */
  async emailPreferences(user: {
    notifyEmail: boolean;
    emailTypes: string[] | null;
  }): Promise<EmailPreferenceDto[]> {
    const ch = channelsOf(await this.row());
    return NOTIFICATION_TYPES.map((type) => {
      const rule = ch[type];
      return {
        type,
        locked: rule.locked,
        enabled: rule.locked ? rule.email : user.emailTypes ? user.emailTypes.includes(type) : rule.email,
      };
    });
  }

  /** Typy obowiązkowe pomijamy: wybór osoby i tak ich nie zmienia. */
  async normalizeEmailTypes(types: string[] | null): Promise<string[] | null> {
    if (types === null) return null;
    const ch = channelsOf(await this.row());
    return [...new Set(types)].filter((t) => ch[t as NotificationType] && !ch[t as NotificationType].locked);
  }
}
