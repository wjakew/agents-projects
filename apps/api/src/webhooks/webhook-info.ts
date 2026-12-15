import { type DbOrTx, webhooks } from '@ap/db';
import { type AgentWebhooksInfoDto, WEBHOOK_LIMIT } from '@ap/shared';
import { count, eq, sql } from 'drizzle-orm';

/** Webhooki agenta w GET /me i /me/permissions: czy zarządza sam, limit, liczba i wyłączone. */
export async function webhookInfo(
  db: DbOrTx,
  agentId: string,
  selfManaged: boolean,
): Promise<AgentWebhooksInfoDto> {
  const [r] = await db
    .select({
      used: count(),
      inactive: sql<number>`count(*) filter (where not ${webhooks.active})`.mapWith(Number),
    })
    .from(webhooks)
    .where(eq(webhooks.agentId, agentId));
  return { selfManaged, max: WEBHOOK_LIMIT, used: r?.used ?? 0, inactive: r?.inactive ?? 0 };
}
