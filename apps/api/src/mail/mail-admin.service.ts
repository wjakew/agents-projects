import { timingSafeEqual } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { type Db, emailDeliveries, emailSuppressions, emailTemplates, mailSettings } from '@ap/db';
import {
  type DnsCheck,
  MAIL_PRESET_INFO,
  MAIL_TEMPLATE_KINDS,
  MAIL_TEMPLATES,
  type MailDeliveryDto,
  type MailDeliveryPageDto,
  type MailDeliveryQuery,
  type MailDeliveryStatus,
  type MailDnsDto,
  type MailKind,
  type MailOverviewDto,
  type MailPreset,
  type MailSettingsDto,
  type MailSuppressionDto,
  type MailSuppressionReason,
  type MailTemplateDto,
  type MailTemplateKind,
  type MailTemplatesDto,
  type MailTestResultDto,
  type UpdateMailSettingsInput,
  type UpdateMailTemplateInput,
} from '@ap/shared';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, lt, or, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { QueuesService } from '../redis/queues.service';
import { iso, isoOrNull } from '../work/common';
import { esc, MailService } from './mail.service';
import { MailSettingsService, sealSecret } from './mail-settings.service';

const PROBLEMS: MailDeliveryStatus[] = ['failed', 'suppressed', 'bounced', 'complained'];
const DNS_TIMEOUT_MS = 3000;

async function txt(name: string): Promise<string[] | null> {
  try {
    const r = await Promise.race([
      dns.resolveTxt(name),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), DNS_TIMEOUT_MS)),
    ]);
    return r.map((parts) => parts.join(''));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOTFOUND' || code === 'ENODATA' ? [] : null;
  }
}
const check = (records: string[] | null, ok: (r: string) => boolean): DnsCheck =>
  records === null ? 'unknown' : records.some(ok) ? 'ok' : 'missing';

/** Administracja → Poczta: ustawienia dostawcy, test, dziennik, blokady i szablony. Tylko administrator. */
@Injectable()
export class MailAdminService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
    private readonly settings: MailSettingsService,
    private readonly mail: MailService,
    private readonly queues: QueuesService,
  ) {}

  // ---------------------------------------------------------------------------------------------------
  // Dostawca

  async getSettings(): Promise<MailSettingsDto> {
    return this.settings.dto(await this.settings.row());
  }

  async overview(): Promise<MailOverviewDto> {
    const week = new Date(Date.now() - 7 * 86_400_000);
    const rows = await this.db
      .select({ status: emailDeliveries.status, n: count() })
      .from(emailDeliveries)
      .where(gte(emailDeliveries.createdAt, week))
      .groupBy(emailDeliveries.status);
    const by = (s: MailDeliveryStatus[]) =>
      rows.filter((r) => s.includes(r.status)).reduce((a, r) => a + r.n, 0);
    const [sup] = await this.db.select({ n: count() }).from(emailSuppressions);
    return {
      settings: await this.getSettings(),
      sentToday: await this.mail.sentToday(),
      last7Days: {
        sent: by(['sent', 'bounced', 'complained']),
        problems: by(PROBLEMS),
        queued: by(['queued']),
      },
      suppressions: sup?.n ?? 0,
    };
  }

  async updateSettings(admin: AuthUser, input: UpdateMailSettingsInput): Promise<MailSettingsDto> {
    const dto = await this.db.transaction(async (tx) => {
      const before = await this.settings.row(tx);
      const set: Partial<typeof mailSettings.$inferInsert> = {};
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const fields = [
        'preset',
        'host',
        'port',
        'security',
        'username',
        'fromName',
        'fromAddress',
        'replyTo',
        'dailyLimit',
        'footer',
      ] as const;
      for (const k of fields) {
        const v = input[k];
        if (v === undefined || v === before[k]) continue;
        (set as Record<string, unknown>)[k] = v === '' ? null : v;
        changes[k] = { from: before[k], to: v };
      }
      // Hasło: puste = bez zmiany, null = usuń. W zdarzeniu tylko informacja, że się zmieniło.
      if (input.password === null && before.passwordEnc) {
        set.passwordEnc = null;
        changes.password = { from: 'set', to: null };
      } else if (input.password) {
        set.passwordEnc = sealSecret(this.cfg.API_KEY_PEPPER, input.password);
        changes.password = { from: before.passwordEnc ? 'set' : null, to: 'set' };
      }
      const preset = (set.preset ?? before.preset) as MailPreset;
      const host = set.host === undefined ? before.host : set.host;
      if (preset !== 'env' && !host)
        throw new BadRequestException({
          title: 'Nieprawidłowe dane',
          errors: [{ path: 'host', message: 'Podaj serwer SMTP' }],
        });
      if (!Object.keys(changes).length) return this.settings.dto(before);
      const [after] = await tx
        .update(mailSettings)
        .set({
          ...set,
          lastTestAt: null,
          lastTestOk: null,
          lastError: null,
          updatedBy: admin.id,
          updatedAt: new Date(),
        })
        .where(eq(mailSettings.id, 1))
        .returning();
      await this.audit.record(tx, {
        type: 'mail.settings.updated',
        actorId: admin.id,
        objectType: 'mail_settings',
        objectId: '1',
        data: { changes },
      });
      return this.settings.dto(after!);
    });
    this.settings.invalidate();
    return dto;
  }

  /** Wiadomość testowa na adres administratora, bez kolejki: wynik od razu. */
  async test(admin: AuthUser): Promise<MailTestResultDto> {
    this.settings.invalidate();
    const test = {
      to: admin.email,
      subject: 'Test poczty z Agents Project',
      text: `Poczta działa. To jest wiadomość testowa z panelu Administracja → Poczta i powiadomienia.\n\n${this.cfg.WEB_ORIGIN}/admin/mail`,
      html: `<div style="font-family:Inter,Arial,sans-serif;color:#172b4d"><h2 style="font-size:20px">Poczta działa</h2><p>To jest wiadomość testowa z panelu Administracja → Poczta i powiadomienia.</p><p><a href="${esc(this.cfg.WEB_ORIGIN)}/admin/mail">Otwórz panel</a></p></div>`,
    };
    const started = Date.now();
    let error: string | null = null;
    let messageId: string | undefined;
    try {
      messageId = (await this.mail.send(test))?.messageId;
    } catch (e) {
      error = (e as Error).message.slice(0, 500);
    }
    const ms = Date.now() - started;
    const ok = !error;
    await this.db.transaction(async (tx) => {
      await this.settings.row(tx);
      await tx.insert(emailDeliveries).values({
        kind: 'test',
        to: admin.email.toLowerCase(),
        subject: test.subject,
        status: ok ? 'sent' : 'failed',
        attempts: 1,
        error,
        providerId: messageId?.replace(/^<|>$/g, '') ?? null,
        sentAt: ok ? new Date() : null,
      });
      await tx
        .update(mailSettings)
        .set({ lastTestAt: new Date(), lastTestOk: ok, lastError: error })
        .where(eq(mailSettings.id, 1));
      await this.audit.record(tx, {
        type: 'mail.settings.tested',
        actorId: admin.id,
        objectType: 'mail_settings',
        objectId: '1',
        data: { ok, ms, error },
      });
    });
    return { ok, error, ms, settings: await this.getSettings() };
  }

  /** SPF, DKIM i DMARC domeny nadawcy (DKIM tylko dla dostawców ze znanymi selektorami). */
  async dns(): Promise<MailDnsDto> {
    const s = await this.getSettings();
    const domain = s.fromAddress.split('@')[1]?.toLowerCase() ?? '';
    if (!domain || domain.endsWith('.local') || domain === 'localhost')
      return { domain, spf: 'unknown', dkim: 'unknown', dmarc: 'unknown' };
    const selectors = s.preset === 'env' ? [] : MAIL_PRESET_INFO[s.preset].dkimSelectors;
    const [spf, dmarc, ...dkim] = await Promise.all([
      txt(domain),
      txt(`_dmarc.${domain}`),
      ...selectors.map((sel) => txt(`${sel}._domainkey.${domain}`)),
    ]);
    const dkimOk = dkim.some((r) => r?.some((x) => /v=DKIM1|k=rsa|p=/i.test(x)));
    return {
      domain,
      spf: check(spf!, (r) => r.toLowerCase().startsWith('v=spf1')),
      dmarc: check(dmarc!, (r) => r.toUpperCase().startsWith('V=DMARC1')),
      dkim: !selectors.length
        ? 'unknown'
        : dkimOk
          ? 'ok'
          : dkim.every((r) => r === null)
            ? 'unknown'
            : 'missing',
    };
  }

  // ---------------------------------------------------------------------------------------------------
  // Dziennik

  private deliveryDto(d: typeof emailDeliveries.$inferSelect): MailDeliveryDto {
    return {
      id: d.id,
      kind: d.kind as MailKind,
      to: d.to,
      subject: d.subject,
      status: d.status,
      attempts: d.attempts,
      providerId: d.providerId,
      error: d.error,
      createdAt: iso(d.createdAt),
      sentAt: isoOrNull(d.sentAt),
      eventAt: isoOrNull(d.eventAt),
      canRetry: d.status === 'failed' && d.text !== null,
    };
  }

  async deliveries(q: MailDeliveryQuery): Promise<MailDeliveryPageDto> {
    const limit = q.limit ?? 50;
    const where: SQL[] = [];
    if (q.status) where.push(eq(emailDeliveries.status, q.status));
    if (q.filter === 'problem') where.push(inArray(emailDeliveries.status, PROBLEMS));
    if (q.filter === 'queued') where.push(eq(emailDeliveries.status, 'queued'));
    if (q.kind) where.push(eq(emailDeliveries.kind, q.kind));
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push(or(ilike(emailDeliveries.to, like), ilike(emailDeliveries.subject, like))!);
    }
    if (q.before) where.push(lt(emailDeliveries.id, q.before));
    const rows = await this.db
      .select()
      .from(emailDeliveries)
      .where(and(...where))
      .orderBy(desc(emailDeliveries.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit).map((d) => this.deliveryDto(d));
    return { items, nextBefore: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
  }

  async retry(admin: AuthUser, id: string): Promise<MailDeliveryDto> {
    const d = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(emailDeliveries)
        .set({ status: 'queued', error: null })
        .where(
          and(
            eq(emailDeliveries.id, id),
            eq(emailDeliveries.status, 'failed'),
            isNotNull(emailDeliveries.text),
          ),
        )
        .returning();
      if (!row) {
        const [exists] = await tx
          .select({ id: emailDeliveries.id })
          .from(emailDeliveries)
          .where(eq(emailDeliveries.id, id));
        if (!exists) throw new NotFoundException('Nie znaleziono wiadomości');
        throw new BadRequestException(
          'Tej wiadomości nie da się ponowić: wysłano ją albo treść już usunięto',
        );
      }
      await this.audit.record(tx, {
        type: 'mail.delivery.retried',
        actorId: admin.id,
        objectType: 'email_delivery',
        objectId: id,
        data: { to: row.to, kind: row.kind },
      });
      return row;
    });
    await this.queues.enqueueMail(d.id, Date.now());
    return this.deliveryDto(d);
  }

  // ---------------------------------------------------------------------------------------------------
  // Blokady

  async suppressions(): Promise<MailSuppressionDto[]> {
    const rows = await this.db.select().from(emailSuppressions).orderBy(desc(emailSuppressions.createdAt));
    return rows.map((r) => ({
      email: r.email,
      reason: r.reason,
      detail: r.detail,
      createdAt: iso(r.createdAt),
    }));
  }

  /** Blokada adresu (ręczna albo z webhooka dostawcy). Zwraca false, gdy adres już był zablokowany. */
  async suppress(
    actorId: string | null,
    email: string,
    reason: MailSuppressionReason,
    detail: string | null,
    source: string,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const ins = await tx
        .insert(emailSuppressions)
        .values({
          email: email.toLowerCase(),
          reason,
          detail: detail?.slice(0, 300) ?? null,
          createdBy: actorId,
        })
        .onConflictDoNothing()
        .returning({ email: emailSuppressions.email });
      if (!ins.length) return false;
      await this.audit.record(tx, {
        type: 'mail.suppression.added',
        actorId,
        objectType: 'email_suppression',
        objectId: email.toLowerCase(),
        data: { reason, source },
      });
      return true;
    });
  }

  async addSuppression(admin: AuthUser, email: string): Promise<MailSuppressionDto[]> {
    if (!(await this.suppress(admin.id, email, 'manual', null, 'admin')))
      throw new BadRequestException('Ten adres jest już zablokowany');
    return this.suppressions();
  }

  async removeSuppression(admin: AuthUser, email: string): Promise<MailSuppressionDto[]> {
    await this.db.transaction(async (tx) => {
      const [r] = await tx
        .delete(emailSuppressions)
        .where(eq(emailSuppressions.email, email.toLowerCase()))
        .returning();
      if (!r) throw new NotFoundException('Ten adres nie jest zablokowany');
      await this.audit.record(tx, {
        type: 'mail.suppression.removed',
        actorId: admin.id,
        objectType: 'email_suppression',
        objectId: r.email,
        data: { reason: r.reason },
      });
    });
    return this.suppressions();
  }

  // ---------------------------------------------------------------------------------------------------
  // Szablony

  async templates(): Promise<MailTemplatesDto> {
    const rows = await this.db.select().from(emailTemplates);
    const by = new Map(rows.map((r) => [r.kind, r]));
    const { footer } = await this.settings.row();
    return {
      footer,
      templates: MAIL_TEMPLATE_KINDS.map((kind): MailTemplateDto => {
        const r = by.get(kind);
        return r
          ? { kind, subject: r.subject, body: r.body, custom: true, updatedAt: iso(r.updatedAt) }
          : {
              kind,
              subject: MAIL_TEMPLATES[kind].subject,
              body: MAIL_TEMPLATES[kind].body,
              custom: false,
              updatedAt: null,
            };
      }),
    };
  }

  async updateTemplate(
    admin: AuthUser,
    kind: MailTemplateKind,
    input: UpdateMailTemplateInput,
  ): Promise<MailTemplatesDto> {
    await this.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .insert(emailTemplates)
        .values({ kind, subject: input.subject, body: input.body, updatedBy: admin.id, updatedAt: now })
        .onConflictDoUpdate({
          target: emailTemplates.kind,
          set: { subject: input.subject, body: input.body, updatedBy: admin.id, updatedAt: now },
        });
      await this.audit.record(tx, {
        type: 'mail.template.updated',
        actorId: admin.id,
        objectType: 'email_template',
        objectId: kind,
        data: { subject: input.subject },
      });
    });
    return this.templates();
  }

  async resetTemplate(admin: AuthUser, kind: MailTemplateKind): Promise<MailTemplatesDto> {
    await this.db.transaction(async (tx) => {
      const r = await tx.delete(emailTemplates).where(eq(emailTemplates.kind, kind)).returning();
      if (!r.length) return;
      await this.audit.record(tx, {
        type: 'mail.template.reset',
        actorId: admin.id,
        objectType: 'email_template',
        objectId: kind,
      });
    });
    return this.templates();
  }

  // ---------------------------------------------------------------------------------------------------
  // Webhook dostawcy (zwroty i skargi)

  /** Sekret z adresu webhooka; porównanie w stałym czasie. */
  async checkWebhook(provider: string, secret: string): Promise<boolean> {
    const s = await this.settings.row();
    if (s.preset !== provider || !MAIL_PRESET_INFO[provider as Exclude<MailPreset, 'env'>]?.webhook)
      return false;
    const a = Buffer.from(secret);
    const b = Buffer.from(s.webhookSecret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * Zdarzenia Brevo (pojedyncze albo paczka): twardy zwrot, nieistniejący adres i blokada u odbiorcy blokują
   * adres; skarga na spam i wypisanie też. Pozostałe (dostarczono, otwarto, miękki zwrot) tylko przechodzą.
   */
  async brevoEvents(body: unknown): Promise<number> {
    const list = (Array.isArray(body) ? body : [body]).slice(0, 100) as Record<string, unknown>[];
    let handled = 0;
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const event = String(e.event ?? '');
      const email = typeof e.email === 'string' ? e.email.trim().toLowerCase() : '';
      if (!email || email.length > 320) continue;
      const bounce = ['hard_bounce', 'invalid_email', 'blocked'].includes(event);
      const complaint = ['spam', 'unsubscribed'].includes(event);
      if (!bounce && !complaint) continue;
      const reason = typeof e.reason === 'string' ? e.reason.slice(0, 300) : null;
      const messageId = typeof e['message-id'] === 'string' ? e['message-id'].replace(/^<|>$/g, '') : null;
      if (messageId)
        await this.db
          .update(emailDeliveries)
          .set({ status: bounce ? 'bounced' : 'complained', eventAt: new Date(), error: reason ?? event })
          .where(and(eq(emailDeliveries.providerId, messageId), eq(emailDeliveries.to, email)));
      await this.suppress(null, email, bounce ? 'hard_bounce' : 'complaint', reason ?? event, 'brevo');
      handled++;
    }
    return handled;
  }
}
