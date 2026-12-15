import {
  artifacts,
  changeRequests,
  type Db,
  diagrams,
  notes,
  notifications,
  projects,
  pushDeliveries,
  tasks,
} from '@ap/db';
import {
  MOBILE_LIMITS,
  type MobilePushContentDto,
  type NotificationActionInput,
  type NotificationType,
  objectHref,
} from '@ap/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { CommentsService } from '../collab/comments.service';
import { ProposalsService } from '../collab/proposals.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { iso } from '../work/common';
import { NotificationsService } from '../work/notifications.service';

type NotificationRow = typeof notifications.$inferSelect;
const REPLY_TARGETS = ['task', 'note', 'diagram'] as const;
type ReplyTarget = (typeof REPLY_TARGETS)[number];

/**
 * Treść powiadomień dla rozszerzenia iOS (tryb prywatny) i akcje z ekranu blokady: przeczytaj, odpowiedz
 * komentarzem, zaakceptuj albo odrzuć propozycję. Akcje idą przez te same serwisy co w przeglądarce.
 */
@Injectable()
export class MobileNotificationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly notifications: NotificationsService,
    private readonly comments: CommentsService,
    private readonly proposals: ProposalsService,
  ) {}

  /** Czy obiekt powiadomienia nadal istnieje (nie w koszu); usunięty albo w koszu: 404, bez treści. */
  private async objectAlive(n: NotificationRow): Promise<boolean> {
    const alive = async (
      t: typeof tasks | typeof notes | typeof diagrams | typeof artifacts | typeof projects,
    ) =>
      (
        await this.db
          .select({ id: t.id })
          .from(t)
          .where(and(eq(t.id, n.objectId), isNull(t.deletedAt)))
          .limit(1)
      ).length > 0;
    switch (n.objectType) {
      case 'task':
        return alive(tasks);
      case 'note':
        return alive(notes);
      case 'diagram':
        return alive(diagrams);
      case 'artifact':
        return alive(artifacts);
      case 'project':
        return alive(projects);
      case 'proposal':
        return (
          (
            await this.db
              .select({ id: changeRequests.id })
              .from(changeRequests)
              .where(eq(changeRequests.id, n.objectId))
              .limit(1)
          ).length > 0
        );
      default:
        return false;
    }
  }

  /**
   * Treść powiadomienia po pushId: tylko odbiorca, najwyżej 24 h od wysłania, obiekt nadal istnieje.
   * Każdy inny przypadek to 404 bez rozróżnienia (bez wycieku, czy pushId istnieje).
   */
  async content(u: AuthUser, pushId: string): Promise<MobilePushContentDto> {
    const notFound = () => new NotFoundException('Powiadomienie wygasło albo nie masz już do niego dostępu');
    const since = new Date(Date.now() - MOBILE_LIMITS.pushContentTtlHours * 3_600_000);
    const [r] = await this.db
      .select({ n: notifications, pushId: pushDeliveries.pushId })
      .from(pushDeliveries)
      .innerJoin(notifications, eq(notifications.id, pushDeliveries.notificationId))
      .where(
        and(
          eq(pushDeliveries.pushId, pushId),
          eq(notifications.recipientId, u.id),
          gt(pushDeliveries.createdAt, since),
        ),
      )
      .limit(1);
    if (!r || !(await this.objectAlive(r.n))) throw notFound();
    return {
      pushId: r.pushId,
      notificationId: r.n.id,
      type: r.n.type as NotificationType,
      title: r.n.title,
      body: r.n.excerpt,
      objectType: r.n.objectType,
      objectKey: r.n.objectKey,
      path: objectHref(r.n.objectType, r.n.objectKey),
      createdAt: iso(r.n.createdAt),
    };
  }

  /** Akcja z powiadomienia. Każda (poza błędem) oznacza je jako przeczytane. */
  async action(u: AuthUser, id: string, input: NotificationActionInput): Promise<void> {
    const [n] = await this.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.id, id), eq(notifications.recipientId, u.id)))
      .limit(1);
    if (!n) throw new NotFoundException('Nie znaleziono powiadomienia');
    if (input.action === 'reply') {
      if (!REPLY_TARGETS.includes(n.objectType as ReplyTarget) || !n.objectKey)
        throw new BadRequestException('Na to powiadomienie nie można odpowiedzieć komentarzem');
      await this.comments.create(u, n.objectType as ReplyTarget, n.objectKey, input.body);
    } else if (input.action === 'accept' || input.action === 'reject') {
      if (n.type !== 'proposal' || n.objectType !== 'proposal')
        throw new BadRequestException('To powiadomienie nie dotyczy propozycji agenta');
      if (input.action === 'accept') await this.proposals.accept(u, n.objectId);
      else await this.proposals.reject(u, n.objectId, input.reason);
    }
    await this.notifications.markRead(u, { ids: [n.id] });
  }
}
