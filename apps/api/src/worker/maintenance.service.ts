import {
  agents,
  apiErrors,
  apiKeys,
  apiUsage,
  artifacts,
  assistantConversations,
  assistantRuns,
  assistantSettings,
  attachments,
  comments,
  type Db,
  diagrams,
  idempotencyKeys,
  notes,
  notifications,
  principals,
  projects,
  revisions,
  sessions,
  tasks,
  users,
  webhookDeliveries,
} from '@ap/db';
import { NOTIFICATION_LABELS, type NotificationType, objectHref, TRASH_RETENTION_DAYS } from '@ap/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, type Column, eq, gt, inArray, isNotNull, isNull, lt, ne, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { MailService } from '../mail/mail.service';
import { channelsOf, emailAllowed, NotificationPolicyService } from '../mail/notification-policy.service';
import { inQuietHours } from '../mobile/push.service';
import { StorageService } from '../work/storage.service';

const DAY = 24 * 3600_000;
const actorP = alias(principals, 'actor_p');

/** Zadania okresowe workera: kosz, sprzątanie tabel technicznych, przypomnienia o kluczach. */
@Injectable()
export class MaintenanceService {
  private readonly log = new Logger('Maintenance');

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly mail: MailService,
    private readonly policy: NotificationPolicyService,
  ) {}

  /**
   * Trwałe usunięcie obiektów z kosza starszych niż 30 dni. Projekt usuwa się razem ze swoimi
   * zadaniami, notatkami i plikami (także tymi, które nie były osobno w koszu). Pliki w magazynie
   * kasujemy po commicie: błąd magazynu zostawia najwyżej osierocony plik, nigdy rekord bez pliku.
   */
  async purgeTrash(now = new Date()): Promise<{
    projects: number;
    tasks: number;
    notes: number;
    diagrams: number;
    artifacts: number;
    files: number;
  }> {
    const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * DAY);
    const old = (c: Column) => and(isNotNull(c), lt(c, cutoff));
    const storageKeys: string[] = [];
    const counts = await this.db.transaction(async (tx) => {
      const p = (await tx.select({ id: projects.id }).from(projects).where(old(projects.deletedAt))).map(
        (r) => r.id,
      );
      const t = (
        await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(or(old(tasks.deletedAt), p.length ? inArray(tasks.projectId, p) : undefined))
      ).map((r) => r.id);
      const n = (
        await tx
          .select({ id: notes.id })
          .from(notes)
          .where(or(old(notes.deletedAt), p.length ? inArray(notes.projectId, p) : undefined))
      ).map((r) => r.id);
      const dg = (
        await tx
          .select({ id: diagrams.id })
          .from(diagrams)
          .where(or(old(diagrams.deletedAt), p.length ? inArray(diagrams.projectId, p) : undefined))
      ).map((r) => r.id);
      const ar = (
        await tx
          .select({ id: artifacts.id })
          .from(artifacts)
          .where(or(old(artifacts.deletedAt), p.length ? inArray(artifacts.projectId, p) : undefined))
      ).map((r) => r.id);
      const ownerFilter = [
        p.length ? and(eq(attachments.ownerType, 'project'), inArray(attachments.ownerId, p)) : undefined,
        t.length ? and(eq(attachments.ownerType, 'task'), inArray(attachments.ownerId, t)) : undefined,
        n.length ? and(eq(attachments.ownerType, 'note'), inArray(attachments.ownerId, n)) : undefined,
      ];
      const files = await tx
        .delete(attachments)
        .where(or(old(attachments.deletedAt), ...ownerFilter))
        .returning({ key: attachments.storageKey });
      storageKeys.push(...files.map((f) => f.key));
      // Komentarze i historia wersji nie mają klucza obcego (wskazują różne tabele): usuwamy je jawnie.
      const commentTargets = [
        t.length ? and(eq(comments.targetType, 'task'), inArray(comments.targetId, t)) : undefined,
        n.length ? and(eq(comments.targetType, 'note'), inArray(comments.targetId, n)) : undefined,
        dg.length ? and(eq(comments.targetType, 'diagram'), inArray(comments.targetId, dg)) : undefined,
        p.length ? and(eq(comments.targetType, 'project'), inArray(comments.targetId, p)) : undefined,
      ].filter(Boolean);
      if (commentTargets.length) await tx.delete(comments).where(or(...commentTargets));
      const all = [...p, ...t, ...n, ...dg];
      if (all.length) await tx.delete(revisions).where(inArray(revisions.objectId, all));
      if (t.length) await tx.delete(tasks).where(inArray(tasks.id, t));
      if (n.length) await tx.delete(notes).where(inArray(notes.id, n));
      if (dg.length) await tx.delete(diagrams).where(inArray(diagrams.id, dg));
      // Wersje artefaktów usuwa kaskada; artefakty z zadań w koszu tracą tylko powiązanie (set null).
      if (ar.length) await tx.delete(artifacts).where(inArray(artifacts.id, ar));
      if (p.length) await tx.delete(projects).where(inArray(projects.id, p));
      const c = {
        projects: p.length,
        tasks: t.length,
        notes: n.length,
        diagrams: dg.length,
        artifacts: ar.length,
        files: files.length,
      };
      if (c.projects + c.tasks + c.notes + c.diagrams + c.artifacts + c.files)
        await this.audit.record(tx, {
          type: 'trash.purged',
          actorId: null,
          objectType: 'system',
          objectId: 'trash',
          data: c,
        });
      return c;
    });
    for (const key of storageKeys)
      await this.storage
        .delete(key)
        .catch((e: Error) => this.log.warn(`Nie usunięto pliku ${key}: ${e.message}`));
    if (counts.projects + counts.tasks + counts.notes + counts.diagrams + counts.artifacts + counts.files)
      this.log.log(
        `Kosz: usunięto ${counts.projects} projektów, ${counts.tasks} zadań, ${counts.notes} notatek, ${counts.diagrams} diagramów, ${counts.artifacts} artefaktów, ${counts.files} plików`,
      );
    return counts;
  }

  /** Dane techniczne z ograniczonym czasem życia. */
  async cleanup(now = new Date()) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    await this.db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, ago(1)));
    await this.db.delete(sessions).where(lt(sessions.expiresAt, now));
    // Dziennik e-maili: zagubione ponowienia, treść nieudanych po kilku dniach, wpisy po 90 dniach.
    await this.mail.sweep(now);
    await this.db
      .delete(webhookDeliveries)
      .where(and(ne(webhookDeliveries.status, 'pending'), lt(webhookDeliveries.createdAt, ago(30))));
    await this.db.delete(apiErrors).where(lt(apiErrors.at, ago(14)));
    await this.db.delete(apiUsage).where(lt(apiUsage.hour, ago(90)));
    // Agent AI (ADR-029): rozmowy i dziennik przebiegów po czasie z ustawień (domyślnie 90 dni).
    const [as] = await this.db
      .select({ days: assistantSettings.retentionDays })
      .from(assistantSettings)
      .limit(1);
    const keep = as?.days ?? 90;
    await this.db.delete(assistantConversations).where(lt(assistantConversations.updatedAt, ago(keep)));
    await this.db.delete(assistantRuns).where(lt(assistantRuns.createdAt, ago(keep)));
    // Przeczytane powiadomienia po 90 dniach.
    await this.db
      .delete(notifications)
      .where(and(isNotNull(notifications.readAt), lt(notifications.createdAt, ago(90))));
  }

  /**
   * E-mail zbiorczy: nieprzeczytane powiadomienia starsze niż kilka minut, jeden e-mail na osobę.
   * Opóźnienie, godziny ciszy i typy według zasad organizacji i wyboru osoby (ADR-023). Powiadomienia, których
   * osoba nie chce dostawać e-mailem, oznaczamy jako obsłużone. Agenci czytają powiadomienia przez API.
   */
  async notificationDigest(now = new Date(), delayMs?: number): Promise<number> {
    const p = await this.policy.row();
    if (
      p.quietStart &&
      p.quietEnd &&
      inQuietHours({ start: p.quietStart, end: p.quietEnd, timeZone: p.timeZone }, now)
    )
      return 0;
    const ch = channelsOf(p);
    const delay = delayMs ?? p.digestDelayMin * 60_000;
    const rows = await this.db
      .select({
        id: notifications.id,
        recipientId: notifications.recipientId,
        type: notifications.type,
        objectType: notifications.objectType,
        objectKey: notifications.objectKey,
        title: notifications.title,
        excerpt: notifications.excerpt,
        email: users.email,
        notifyEmail: users.notifyEmail,
        emailTypes: users.emailTypes,
        actorName: actorP.displayName,
      })
      .from(notifications)
      .innerJoin(users, eq(users.id, notifications.recipientId))
      .leftJoin(actorP, eq(actorP.id, notifications.actorId))
      .where(
        and(
          isNull(notifications.readAt),
          isNull(notifications.emailedAt),
          lt(notifications.createdAt, new Date(now.getTime() - delay)),
          eq(users.status, 'active'),
        ),
      )
      .orderBy(asc(notifications.createdAt))
      .limit(500);
    const byUser = new Map<string, typeof rows>();
    const skipped: string[] = [];
    for (const r of rows)
      if (emailAllowed(ch, r, r.type)) byUser.set(r.recipientId, [...(byUser.get(r.recipientId) ?? []), r]);
      else skipped.push(r.id);
    if (skipped.length)
      await this.db.update(notifications).set({ emailedAt: now }).where(inArray(notifications.id, skipped));
    let sent = 0;
    for (const list of byUser.values()) {
      const items = list.slice(0, 20).map((n) => ({
        line: `${n.actorName ?? 'Ktoś'} ${NOTIFICATION_LABELS[n.type as NotificationType] ?? ''}: ${n.objectKey ? `${n.objectKey} ` : ''}${n.title}`,
        excerpt: n.excerpt,
        href: `${this.cfg.WEB_ORIGIN}${objectHref(n.objectType, n.objectKey)}`,
      }));
      // Limit dzienny dostawcy: powiadomienia czekają do następnego przebiegu (po północy).
      if ((await this.mail.sendNotificationDigest(list[0]!.email, items, this.cfg.WEB_ORIGIN)) === 'deferred')
        break;
      await this.db
        .update(notifications)
        .set({ emailedAt: now })
        .where(
          inArray(
            notifications.id,
            list.map((n) => n.id),
          ),
        );
      sent++;
    }
    return sent;
  }

  /**
   * Klucze aktywnych agentów wygasające w ciągu 7 dni: jedno przypomnienie na klucz, do właściciela
   * agenta, a gdy go nie ma, do wszystkich aktywnych administratorów.
   */
  async keyExpiryReminders(now = new Date()): Promise<number> {
    const keys = await this.db
      .select({
        id: apiKeys.id,
        prefix: apiKeys.prefix,
        expiresAt: apiKeys.expiresAt,
        agentId: agents.id,
        agentName: principals.displayName,
        ownerId: agents.ownerId,
      })
      .from(apiKeys)
      .innerJoin(agents, eq(agents.id, apiKeys.agentId))
      .innerJoin(principals, eq(principals.id, agents.id))
      .where(
        and(
          isNull(apiKeys.revokedAt),
          isNull(apiKeys.expiryNotifiedAt),
          gt(apiKeys.expiresAt, now),
          lt(apiKeys.expiresAt, new Date(now.getTime() + 7 * DAY)),
          eq(agents.status, 'active'),
        ),
      );
    if (!keys.length) return 0;
    const admins = (
      await this.db
        .select({ email: users.email })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
    ).map((u) => u.email);
    const owners = new Map(
      (
        await this.db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(
            and(
              inArray(
                users.id,
                keys
                  .flatMap((k) => (k.ownerId ? [k.ownerId] : []))
                  .concat(['00000000-0000-0000-0000-000000000000']),
              ),
              eq(users.status, 'active'),
            ),
          )
      ).map((u) => [u.id, u.email]),
    );
    const byAgent = new Map<string, typeof keys>();
    for (const k of keys) byAgent.set(k.agentId, [...(byAgent.get(k.agentId) ?? []), k]);
    for (const [agentId, list] of byAgent) {
      const owner = list[0]!.ownerId ? owners.get(list[0]!.ownerId) : undefined;
      const to = owner ? [owner] : admins;
      const link = `${this.cfg.WEB_ORIGIN}/admin/agents/${agentId}`;
      let deferred = false;
      for (const email of to)
        deferred =
          (await this.mail.sendKeyExpiry(
            email,
            list[0]!.agentName,
            list.map((k) => ({ prefix: k.prefix, expiresAt: k.expiresAt! })),
            link,
          )) === 'deferred' || deferred;
      // Limit dzienny: przypomnienie pójdzie przy kolejnym przebiegu.
      if (deferred) continue;
      await this.db
        .update(apiKeys)
        .set({ expiryNotifiedAt: now })
        .where(
          inArray(
            apiKeys.id,
            list.map((k) => k.id),
          ),
        );
    }
    return keys.length;
  }
}
