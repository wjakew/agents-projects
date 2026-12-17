import { agents, type Db, type DbOrTx, notifications, principals, projects, users } from '@ap/db';
import type { NotificationDto, NotificationPageDto, NotificationType } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { AgentAuthService } from '../agents/agent-auth.service';
import { builtinAssistantId, enqueueAssistantRun } from '../assistant/assistant-queue';
import type { Actor } from '../common/decorators';
import { authorId, requestContext } from '../common/request-context';
import { InjectDb } from '../db/db.module';
import { createPushDeliveries } from '../mobile/push-outbox';
import { createNotificationDeliveries } from '../webhooks/notification-outbox';
import { inScope } from './access';
import { asRef, iso, isoOrNull, pref } from './common';

const RESOURCE: Record<string, 'tasks' | 'notes' | 'projects'> = {
  task: 'tasks',
  note: 'notes',
  project: 'projects',
};

export interface NotifyItem {
  recipientId: string;
  type: NotificationType;
  objectType: string;
  objectId: string;
  objectKey: string | null;
  title: string;
  excerpt?: string;
  projectId?: string | null;
  /** Komentarz albo wiadomość, z której pochodzi wzmianka (dla odpowiedzi Agenta AI). */
  sourceId?: string;
}

/**
 * Powiadomienia dla ludzi (w aplikacji i e-mailem) oraz agentów (przez API i MCP). Tworzone
 * w transakcji zmiany, której dotyczą. Autor zmiany nie dostaje powiadomienia o własnej zmianie,
 * a jedna osoba dostaje najwyżej jedno powiadomienie na zmianę (pierwsze z listy wygrywa).
 */
@Injectable()
export class NotificationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly agentAuth: AgentAuthService,
  ) {}

  /** Agent dostaje powiadomienie tylko o obiekcie, który może przeczytać w swoim zakresie. */
  private async agentCanSee(tx: DbOrTx, agentId: string, i: NotifyItem): Promise<boolean> {
    // Decyzja o własnej propozycji agenta: zawsze do niego (to jego zmiana, nie cudzy obiekt).
    if (i.type === 'proposal_decided') return true;
    const a = await this.agentAuth.loadAgent(agentId);
    // Czat jest globalny (ADR-028): wystarczy odczyt czatu, bez zakresu projektów.
    if (i.objectType === 'chat_message') return !!a?.permissions.chat.includes('read');
    const res = RESOURCE[i.objectType];
    if (!a || !res || !a.permissions[res]?.includes('read')) return false;
    const projectId = i.projectId ?? null;
    let leadId: string | null = null;
    if (projectId && a.scope.mode === 'lead') {
      const [p] = await tx
        .select({ leadId: projects.leadId })
        .from(projects)
        .where(eq(projects.id, projectId));
      leadId = p?.leadId ?? null;
    }
    return inScope(a, { projectId, leadId });
  }

  async notify(tx: DbOrTx, by: string | null, all: NotifyItem[]): Promise<void> {
    // Agent AI w imieniu osoby (ADR-029): powiadomienie jest od Agenta AI. W rozmowie (zakładka Agent)
    // osoba, która zleciła zmianę, nie dostaje powiadomień o niej: widzi wynik w rozmowie.
    const actorId = by ? authorId(by) : null;
    const delegated = requestContext.getStore()?.assistant;
    const seen = new Set<string>(actorId ? [actorId] : []);
    if (delegated?.trigger === 'chat') seen.add(delegated.userId);
    let items = all;
    // @Agent AI: zamiast powiadomienia przebieg w kolejce; nie odpowiada sam sobie.
    const assistant = await builtinAssistantId(tx);
    if (assistant && items.some((i) => i.recipientId === assistant)) {
      const mention = items.find((i) => i.recipientId === assistant && i.type === 'mention');
      items = items.filter((i) => i.recipientId !== assistant);
      if (mention && by && actorId !== assistant)
        await enqueueAssistantRun(tx, {
          trigger: 'mention',
          requestedBy: by,
          objectType: mention.objectType,
          objectId: mention.objectId,
          objectKey: mention.objectKey,
          projectId: mention.projectId ?? null,
          sourceId: mention.sourceId ?? null,
        });
    }
    const unique = items.filter((i) => !seen.has(i.recipientId) && seen.add(i.recipientId));
    if (!unique.length) return;
    // Tylko aktywne osoby i agenci.
    const active = await tx
      .select({ id: principals.id, kind: principals.kind })
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(
        and(
          inArray(
            principals.id,
            unique.map((i) => i.recipientId),
          ),
          or(eq(users.status, 'active'), eq(agents.status, 'active')),
        ),
      );
    const ok = new Set<string>();
    for (const a of active) {
      const item = unique.find((i) => i.recipientId === a.id)!;
      if (a.kind !== 'agent' || (await this.agentCanSee(tx, a.id, item))) ok.add(a.id);
    }
    const rows = unique
      .filter((i) => ok.has(i.recipientId))
      .map(({ sourceId: _source, ...i }) => ({
        ...i,
        actorId,
        excerpt: (i.excerpt ?? '').slice(0, 300),
        title: i.title.slice(0, 300),
      }));
    if (!rows.length) return;
    const created = await tx.insert(notifications).values(rows).returning({
      id: notifications.id,
      recipientId: notifications.recipientId,
      type: notifications.type,
      actorId: notifications.actorId,
      objectType: notifications.objectType,
      objectKey: notifications.objectKey,
      title: notifications.title,
      excerpt: notifications.excerpt,
      projectId: notifications.projectId,
      createdAt: notifications.createdAt,
    });
    // Push na telefony odbiorców (ADR-022) i webhooki agentów (ADR-024): wysyłki w tej samej
    // transakcji, worker wysyła po commicie.
    await createPushDeliveries(tx, created);
    await createNotificationDeliveries(tx, created);
  }

  async list(actor: Actor, q: { unread: boolean; limit: number }): Promise<NotificationPageDto> {
    const mine = eq(notifications.recipientId, actor.id);
    const rows = await this.db
      .select({
        id: notifications.id,
        type: notifications.type,
        objectType: notifications.objectType,
        objectKey: notifications.objectKey,
        title: notifications.title,
        excerpt: notifications.excerpt,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
        actor: pref(principals),
      })
      .from(notifications)
      .leftJoin(principals, eq(principals.id, notifications.actorId))
      .where(and(mine, q.unread ? isNull(notifications.readAt) : undefined))
      .orderBy(desc(notifications.createdAt))
      .limit(q.limit);
    const [u] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(mine, isNull(notifications.readAt)));
    return {
      unread: u?.n ?? 0,
      items: rows.map(
        (r): NotificationDto => ({
          id: r.id,
          type: r.type as NotificationType,
          actor: asRef(r.actor),
          objectType: r.objectType,
          objectKey: r.objectKey,
          title: r.title,
          excerpt: r.excerpt,
          createdAt: iso(r.createdAt),
          readAt: isoOrNull(r.readAt),
        }),
      ),
    };
  }

  async markRead(actor: Actor, input: { ids?: string[]; all?: boolean }): Promise<{ unread: number }> {
    const mine = and(eq(notifications.recipientId, actor.id), isNull(notifications.readAt));
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(input.all ? mine : and(mine, inArray(notifications.id, input.ids ?? [])));
    const [u] = await this.db.select({ n: count() }).from(notifications).where(mine);
    return { unread: u?.n ?? 0 };
  }
}
