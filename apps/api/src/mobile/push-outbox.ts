import { type DbOrTx, mobileDevices, mobileSettings, pushDeliveries } from '@ap/db';
import { MOBILE_PREFIXES } from '@ap/shared';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { newToken } from '../common/crypto';
import { channelsOf, loadPolicy, pushAllowed } from '../mail/notification-policy.service';
import { pushActive } from './mobile-settings.service';

export const newPushId = () => `${MOBILE_PREFIXES.pushId}${newToken()}`;

/**
 * Wysyłki push dla nowych powiadomień, w transakcji, która je tworzy (outbox): po commicie dispatcher dodaje
 * zadania do kolejki, a worker wysyła do APNs (bezpośrednio albo przez przekaźnik). Bez danych dostępowych
 * aktywnego trybu albo przy wyłączonej aplikacji
 * nic nie powstaje. Typ powiadomienia musi być włączony w preferencjach urządzenia (albo domyślnie w zasadach
 * organizacji; typ obowiązkowy według zasad, ADR-023).
 */
export async function createPushDeliveries(
  tx: DbOrTx,
  items: { id: string; recipientId: string; type: string }[],
): Promise<number> {
  if (!items.length) return 0;
  const devices = await tx
    .select({ id: mobileDevices.id, userId: mobileDevices.userId, prefs: mobileDevices.pushPrefs })
    .from(mobileDevices)
    .where(
      and(
        inArray(mobileDevices.userId, [...new Set(items.map((i) => i.recipientId))]),
        isNull(mobileDevices.revokedAt),
        isNotNull(mobileDevices.apnsToken),
      ),
    );
  if (!devices.length) return 0;
  const [s] = await tx
    .select({
      enabled: mobileSettings.enabled,
      pushMode: mobileSettings.pushMode,
      apnsKeyEnc: mobileSettings.apnsKeyEnc,
      pushRelayKeyEnc: mobileSettings.pushRelayKeyEnc,
      pushRelayUrl: mobileSettings.pushRelayUrl,
    })
    .from(mobileSettings)
    .where(eq(mobileSettings.id, 1));
  if (!s?.enabled || !pushActive(s)) return 0;
  const ch = channelsOf(await loadPolicy(tx));
  const rows = items.flatMap((n) =>
    devices
      .filter((d) => d.userId === n.recipientId && pushAllowed(ch, d.prefs.pushTypes, n.type))
      .map((d) => ({ pushId: newPushId(), notificationId: n.id, deviceId: d.id })),
  );
  if (rows.length) await tx.insert(pushDeliveries).values(rows).onConflictDoNothing();
  return rows.length;
}
