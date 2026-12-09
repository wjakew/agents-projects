import {
  agents,
  apiErrors,
  apiKeys,
  apiUsage,
  attachments,
  type Db,
  idempotencyKeys,
  notes,
  principals,
  projects,
  sessions,
  tasks,
  users,
  webhookDeliveries,
} from '@ap/db';
import { TRASH_RETENTION_DAYS } from '@ap/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, type Column, eq, gt, inArray, isNotNull, isNull, lt, ne, or } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { MailService } from '../mail/mail.service';
import { StorageService } from '../work/storage.service';

const DAY = 24 * 3600_000;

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
  ) {}

  /**
   * Trwałe usunięcie obiektów z kosza starszych niż 30 dni. Projekt usuwa się razem ze swoimi
   * zadaniami, notatkami i plikami (także tymi, które nie były osobno w koszu). Pliki w magazynie
   * kasujemy po commicie: błąd magazynu zostawia najwyżej osierocony plik, nigdy rekord bez pliku.
   */
  async purgeTrash(
    now = new Date(),
  ): Promise<{ projects: number; tasks: number; notes: number; files: number }> {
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
      if (t.length) await tx.delete(tasks).where(inArray(tasks.id, t));
      if (n.length) await tx.delete(notes).where(inArray(notes.id, n));
      if (p.length) await tx.delete(projects).where(inArray(projects.id, p));
      const c = { projects: p.length, tasks: t.length, notes: n.length, files: files.length };
      if (c.projects + c.tasks + c.notes + c.files)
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
    if (counts.projects + counts.tasks + counts.notes + counts.files)
      this.log.log(
        `Kosz: usunięto ${counts.projects} projektów, ${counts.tasks} zadań, ${counts.notes} notatek, ${counts.files} plików`,
      );
    return counts;
  }

  /** Dane techniczne z ograniczonym czasem życia. */
  async cleanup(now = new Date()) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    await this.db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, ago(1)));
    await this.db.delete(sessions).where(lt(sessions.expiresAt, now));
    await this.db
      .delete(webhookDeliveries)
      .where(and(ne(webhookDeliveries.status, 'pending'), lt(webhookDeliveries.createdAt, ago(30))));
    await this.db.delete(apiErrors).where(lt(apiErrors.at, ago(14)));
    await this.db.delete(apiUsage).where(lt(apiUsage.hour, ago(90)));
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
      for (const email of to)
        await this.mail.sendKeyExpiry(
          email,
          list[0]!.agentName,
          list.map((k) => ({ prefix: k.prefix, expiresAt: k.expiresAt! })),
          link,
        );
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
