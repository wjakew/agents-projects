import { type DbOrTx, principals, uuidv7, webhookDeliveries, webhooks } from '@ap/db';
import type { NotificationDto, NotificationType, WebhookPayload } from '@ap/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { asRef, iso, pref } from '../work/common';

export interface CreatedNotification {
  id: string;
  recipientId: string;
  type: string;
  actorId: string | null;
  objectType: string;
  objectKey: string | null;
  title: string;
  excerpt: string;
  projectId: string | null;
  createdAt: Date;
}

/**
 * Dostarczenia webhooków dla nowych powiadomień agentów (ADR-024), w transakcji, która je tworzy (outbox):
 * po commicie dispatcher dodaje zadania do kolejki (queued_at = null). Webhook musi mieć typ
 * notification.<typ> w eventTypes (pusta lista ich nie obejmuje) i pasować do filtra projektów.
 * Zakres agenta sprawdza już NotificationsService przy tworzeniu powiadomienia.
 */
export async function createNotificationDeliveries(
  tx: DbOrTx,
  items: CreatedNotification[],
): Promise<number> {
  if (!items.length) return 0;
  const hooks = await tx
    .select({
      id: webhooks.id,
      agentId: webhooks.agentId,
      types: webhooks.eventTypes,
      projectIds: webhooks.projectIds,
    })
    .from(webhooks)
    .where(
      and(
        inArray(webhooks.agentId, [...new Set(items.map((i) => i.recipientId))]),
        eq(webhooks.active, true),
      ),
    );
  if (!hooks.length) return 0;
  const actorIds = [...new Set(items.flatMap((i) => (i.actorId ? [i.actorId] : [])))];
  const actors = actorIds.length
    ? await tx.select(pref(principals)).from(principals).where(inArray(principals.id, actorIds))
    : [];
  const byId = new Map(actors.map((a) => [a.id, a]));

  const rows: (typeof webhookDeliveries.$inferInsert)[] = [];
  for (const n of items) {
    const type = `notification.${n.type}`;
    for (const h of hooks) {
      if (h.agentId !== n.recipientId || !h.types.includes(type)) continue;
      if (h.projectIds.length && (!n.projectId || !h.projectIds.includes(n.projectId))) continue;
      const notification: NotificationDto = {
        id: n.id,
        type: n.type as NotificationType,
        actor: asRef((n.actorId && byId.get(n.actorId)) || null),
        objectType: n.objectType,
        objectKey: n.objectKey,
        title: n.title,
        excerpt: n.excerpt,
        createdAt: iso(n.createdAt),
        readAt: null,
      };
      const id = uuidv7();
      const payload: WebhookPayload = {
        id,
        type,
        createdAt: new Date().toISOString(),
        webhookId: h.id,
        event: null,
        notification,
      };
      rows.push({ id, webhookId: h.id, notificationId: n.id, eventType: type, payload: { ...payload } });
    }
  }
  if (rows.length) await tx.insert(webhookDeliveries).values(rows).onConflictDoNothing();
  return rows.length;
}
