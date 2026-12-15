import { agents, type Db, projects, uuidv7, webhookDeliveries, webhooks } from '@ap/db';
import {
  type CreatedWebhookDto,
  type CreateWebhookInput,
  type UpdateWebhookInput,
  WEBHOOK_LIMIT,
  type WebhookDeliveryDto,
  type WebhookDto,
  type WebhookEventType,
  type WebhookPayload,
} from '@ap/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { QueuesService } from '../redis/queues.service';
import { iso } from '../work/common';
import { ProjectsService } from '../work/projects.service';
import { assertPublicUrl, BlockedUrlError } from './ssrf';
import { encryptSecret, newWebhookSecret } from './webhook-crypto';

type Row = typeof webhooks.$inferSelect;

/**
 * Webhooki należą do agenta i dostają tylko zdarzenia, które ten agent może zobaczyć.
 * Agent zarządza swoimi webhookami przez API, administrator wszystkimi w aplikacji.
 */
@Injectable()
export class WebhooksService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
    private readonly queues: QueuesService,
    private readonly projectsSvc: ProjectsService,
  ) {}

  /** Agent: zawsze on sam. Człowiek: tylko admin i wskazany agent. */
  private ownerFor(actor: Actor, agentId?: string): string {
    if (actor.kind === 'agent') return actor.id;
    if (actor.role !== 'admin') throw new ForbiddenException('Webhookami zarządza administrator');
    if (!agentId || !/^[0-9a-f-]{36}$/i.test(agentId))
      throw new BadRequestException('Wskaż agenta (agentId)');
    return agentId;
  }

  /** Zmiany webhooków: agent tylko gdy administrator nie wyłączył samodzielnego zarządzania. */
  private assertCanManage(actor: Actor) {
    if (actor.kind === 'agent' && !actor.selfWebhooks)
      throw new ForbiddenException(
        'Administrator wyłączył samodzielne zarządzanie webhookami. Poproś administratora o zmianę.',
      );
  }

  /** Webhook do zmiany: istnieje, należy do agenta i agent może nim zarządzać. */
  private async writable(actor: Actor, id: string): Promise<Row> {
    const w = await this.row(actor, id);
    this.assertCanManage(actor);
    return w;
  }

  private async row(actor: Actor, id: string): Promise<Row> {
    const [w] = await this.db.select().from(webhooks).where(eq(webhooks.id, id));
    if (!w || (actor.kind === 'agent' && w.agentId !== actor.id))
      throw new NotFoundException('Nie znaleziono webhooka');
    if (actor.kind === 'user' && actor.role !== 'admin')
      throw new ForbiddenException('Webhookami zarządza administrator');
    return w;
  }

  private async toDtos(rows: Row[]): Promise<WebhookDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const projectIds = [...new Set(rows.flatMap((r) => r.projectIds))];
    const [refs, last] = await Promise.all([
      projectIds.length
        ? this.db
            .select({ id: projects.id, key: projects.key, name: projects.name })
            .from(projects)
            .where(inArray(projects.id, projectIds))
        : Promise.resolve([]),
      this.db
        .selectDistinctOn([webhookDeliveries.webhookId], {
          webhookId: webhookDeliveries.webhookId,
          status: webhookDeliveries.status,
          at: sql<Date>`coalesce(${webhookDeliveries.lastAttemptAt}, ${webhookDeliveries.createdAt})`.mapWith(
            webhookDeliveries.createdAt,
          ),
          responseStatus: webhookDeliveries.responseStatus,
        })
        .from(webhookDeliveries)
        .where(inArray(webhookDeliveries.webhookId, ids))
        .orderBy(webhookDeliveries.webhookId, desc(webhookDeliveries.createdAt)),
    ]);
    const byId = new Map(refs.map((p) => [p.id, { key: p.key, name: p.name }]));
    const lastBy = new Map(last.map((l) => [l.webhookId, l]));
    return rows.map((r) => {
      const l = lastBy.get(r.id);
      return {
        id: r.id,
        agentId: r.agentId,
        url: r.url,
        description: r.description,
        eventTypes: r.eventTypes as WebhookEventType[],
        projects: r.projectIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
        includeOwn: r.includeOwn,
        active: r.active,
        disabledReason: r.disabledReason,
        createdAt: iso(r.createdAt),
        lastDelivery: l ? { status: l.status, at: iso(l.at), responseStatus: l.responseStatus } : null,
      };
    });
  }

  private async checkUrl(url: string) {
    try {
      await assertPublicUrl(url, this.cfg.WEBHOOK_ALLOW_PRIVATE);
    } catch (e) {
      if (e instanceof BlockedUrlError)
        throw new BadRequestException({ detail: e.message, errors: [{ path: 'url', message: e.message }] });
      throw e;
    }
  }

  /** Klucze projektów → id. Agent podaje tylko projekty ze swojego zakresu (inaczej 404). */
  private async projectIds(actor: Actor, keys: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const key of [...new Set(keys)]) {
      if (actor.kind === 'agent') ids.push((await this.projectsSvc.findForActor(this.db, actor, key)).id);
      else {
        const [p] = await this.db.select({ id: projects.id }).from(projects).where(eq(projects.key, key));
        if (!p) throw new BadRequestException(`Nie znaleziono projektu: ${key}`);
        ids.push(p.id);
      }
    }
    return ids;
  }

  async list(actor: Actor, agentId?: string): Promise<WebhookDto[]> {
    const owner = this.ownerFor(actor, agentId);
    const rows = await this.db
      .select()
      .from(webhooks)
      .where(eq(webhooks.agentId, owner))
      .orderBy(webhooks.createdAt);
    return this.toDtos(rows);
  }

  async get(actor: Actor, id: string): Promise<WebhookDto> {
    return (await this.toDtos([await this.row(actor, id)]))[0]!;
  }

  async create(actor: Actor, input: CreateWebhookInput): Promise<CreatedWebhookDto> {
    const agentId = this.ownerFor(actor, input.agentId);
    this.assertCanManage(actor);
    const [agent] = await this.db.select({ id: agents.id }).from(agents).where(eq(agents.id, agentId));
    if (!agent) throw new BadRequestException('Nie znaleziono agenta');
    const count = await this.db.$count(webhooks, eq(webhooks.agentId, agentId));
    if (count >= WEBHOOK_LIMIT)
      throw new ConflictException(`Agent może mieć najwyżej ${WEBHOOK_LIMIT} webhooków`);
    await this.checkUrl(input.url);
    const projectIds = await this.projectIds(actor, input.projectKeys);
    const secret = newWebhookSecret();
    const id = uuidv7();
    await this.db.transaction(async (tx) => {
      await tx.insert(webhooks).values({
        id,
        agentId,
        url: input.url,
        description: input.description,
        secretEnc: encryptSecret(this.cfg.API_KEY_PEPPER, secret),
        eventTypes: input.eventTypes,
        projectIds,
        includeOwn: input.includeOwn,
        createdBy: actor.id,
      });
      await this.audit.record(tx, {
        type: 'webhook.created',
        actorId: actor.id,
        objectType: 'webhook',
        objectId: id,
        data: { agentId, url: input.url },
      });
    });
    return { webhook: await this.get(actor, id), secret };
  }

  async update(actor: Actor, id: string, input: UpdateWebhookInput): Promise<WebhookDto> {
    const cur = await this.writable(actor, id);
    if (input.url !== undefined) await this.checkUrl(input.url);
    const set: Partial<typeof webhooks.$inferInsert> = { updatedAt: new Date() };
    if (input.url !== undefined) set.url = input.url;
    if (input.description !== undefined) set.description = input.description;
    if (input.eventTypes !== undefined) set.eventTypes = input.eventTypes;
    if (input.projectKeys !== undefined) set.projectIds = await this.projectIds(actor, input.projectKeys);
    if (input.includeOwn !== undefined) set.includeOwn = input.includeOwn;
    if (input.active !== undefined) {
      set.active = input.active;
      // Ponowne włączenie zaczyna liczenie porażek od zera.
      if (input.active) Object.assign(set, { disabledReason: null, consecutiveFailures: 0 });
    }
    await this.db.transaction(async (tx) => {
      await tx.update(webhooks).set(set).where(eq(webhooks.id, cur.id));
      await this.audit.record(tx, {
        type: 'webhook.updated',
        actorId: actor.id,
        objectType: 'webhook',
        objectId: cur.id,
        data: { agentId: cur.agentId, fields: Object.keys(input) },
      });
    });
    return this.get(actor, id);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    const cur = await this.writable(actor, id);
    await this.db.transaction(async (tx) => {
      await tx.delete(webhooks).where(eq(webhooks.id, cur.id));
      await this.audit.record(tx, {
        type: 'webhook.deleted',
        actorId: actor.id,
        objectType: 'webhook',
        objectId: cur.id,
        data: { agentId: cur.agentId, url: cur.url },
      });
    });
  }

  async rotateSecret(actor: Actor, id: string): Promise<CreatedWebhookDto> {
    const cur = await this.writable(actor, id);
    const secret = newWebhookSecret();
    await this.db.transaction(async (tx) => {
      await tx
        .update(webhooks)
        .set({ secretEnc: encryptSecret(this.cfg.API_KEY_PEPPER, secret), updatedAt: new Date() })
        .where(eq(webhooks.id, cur.id));
      await this.audit.record(tx, {
        type: 'webhook.secret_rotated',
        actorId: actor.id,
        objectType: 'webhook',
        objectId: cur.id,
        data: { agentId: cur.agentId },
      });
    });
    return { webhook: await this.get(actor, id), secret };
  }

  async deliveries(actor: Actor, id: string, limit = 50): Promise<WebhookDeliveryDto[]> {
    const w = await this.row(actor, id);
    const rows = await this.db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.webhookId, w.id))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(Math.min(Math.max(limit, 1), 200));
    return rows.map(toDeliveryDto);
  }

  /** Ping: dostarczenie bez zdarzenia, żeby sprawdzić adres i weryfikację podpisu. */
  async test(actor: Actor, id: string): Promise<WebhookDeliveryDto> {
    const w = await this.writable(actor, id);
    const deliveryId = uuidv7();
    const payload: WebhookPayload = {
      id: deliveryId,
      type: 'ping',
      createdAt: new Date().toISOString(),
      webhookId: w.id,
      event: null,
      notification: null,
    };
    const [d] = await this.db
      .insert(webhookDeliveries)
      .values({
        id: deliveryId,
        webhookId: w.id,
        eventType: 'ping',
        payload: { ...payload },
        queuedAt: new Date(),
      })
      .returning();
    await this.queues.enqueueDelivery(deliveryId, 0);
    return toDeliveryDto(d!);
  }

  /** Ręczne ponowienie: nowa seria prób z pełną liczbą ponowień. */
  async retry(actor: Actor, id: string, deliveryId: string): Promise<WebhookDeliveryDto> {
    const w = await this.writable(actor, id);
    const [d] = await this.db
      .update(webhookDeliveries)
      .set({
        status: 'pending',
        round: sql`${webhookDeliveries.round} + 1`,
        nextAttemptAt: null,
        error: null,
        queuedAt: new Date(),
      })
      .where(
        and(
          eq(webhookDeliveries.id, deliveryId),
          eq(webhookDeliveries.webhookId, w.id),
          inArray(webhookDeliveries.status, ['failed', 'succeeded']),
        ),
      )
      .returning();
    if (!d) throw new NotFoundException('Nie znaleziono zakończonego dostarczenia');
    await this.queues.enqueueDelivery(d.id, d.round);
    return toDeliveryDto(d);
  }
}

export function toDeliveryDto(d: typeof webhookDeliveries.$inferSelect): WebhookDeliveryDto {
  const p = d.payload as Partial<WebhookPayload>;
  return {
    id: d.id,
    eventSeq: d.eventSeq,
    eventType: d.eventType,
    objectKey: p.event?.objectKey ?? p.notification?.objectKey ?? null,
    status: d.status,
    attempts: d.attempts,
    responseStatus: d.responseStatus,
    error: d.error,
    durationMs: d.durationMs,
    createdAt: iso(d.createdAt),
    lastAttemptAt: d.lastAttemptAt ? iso(d.lastAttemptAt) : null,
    nextAttemptAt: d.nextAttemptAt ? iso(d.nextAttemptAt) : null,
    deliveredAt: d.deliveredAt ? iso(d.deliveredAt) : null,
  };
}
