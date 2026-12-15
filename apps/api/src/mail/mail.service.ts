import { type Db, emailDeliveries, emailSuppressions, emailTemplates } from '@ap/db';
import {
  APP_NAME,
  fillTemplate,
  MAIL_CRITICAL_KINDS,
  MAIL_LIMITS,
  MAIL_SOFT_LIMIT,
  MAIL_TEMPLATES,
  type MailKind,
  type MailTemplateKind,
} from '@ap/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { type MailJob, QueuesService } from '../redis/queues.service';
import { MailSettingsService } from './mail-settings.service';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Wynik przekazania wiadomości do wysyłki. */
export type DeliverResult = 'sent' | 'queued' | 'suppressed' | 'deferred';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const paragraphs = (s: string) => esc(s).replace(/\r?\n/g, '<br>');
const layout = (title: string, bodyHtml: string, cta: string, link: string, footer: string | null) =>
  `<div style="font-family:Inter,Arial,sans-serif;color:#172b4d;max-width:520px">
<h2 style="font-size:20px">${esc(title)}</h2><p>${bodyHtml}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#0c66e4;color:#fff;padding:8px 14px;border-radius:3px;text-decoration:none">${esc(cta)}</a></p>
<p style="color:#626f86;font-size:13px">Jeśli przycisk nie działa, skopiuj link: ${esc(link)}</p>${
    footer
      ? `\n<p style="color:#626f86;font-size:12px;border-top:1px solid #dfe1e6;padding-top:8px">${paragraphs(footer)}</p>`
      : ''
  }</div>`;

/** Wysłane dziś według strefy Europe/Warsaw (wiadomości, które wyszły do dostawcy). */
export const SENT_TODAY = sql`${emailDeliveries.sentAt} >= (date_trunc('day', now() at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw')`;

/**
 * Wysyłka e-mail (ADR-023): każda wiadomość trafia do dziennika email_deliveries. Pierwsza próba od razu,
 * nieudane ponawia kolejka mail. Adresy z blokad są pomijane, a niekrytyczne wiadomości czekają po zużyciu
 * 90% limitu dziennego. Treść z szablonów (temat i tekst nad przyciskiem można zmienić w panelu).
 */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly settings: MailSettingsService,
    private readonly queues: QueuesService,
  ) {}

  /** Wysłanie do dostawcy (SMTP). Zwraca Message-ID bez nawiasów. Testy podmieniają tę metodę. */
  async send(msg: MailMessage): Promise<{ messageId?: string } | undefined> {
    const m = await this.settings.resolve();
    const info = await m.transport.sendMail({
      from: m.from.name ? { name: m.from.name, address: m.from.address } : m.from.address,
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
      ...msg,
    });
    return { messageId: info.messageId };
  }

  async sentToday(): Promise<number> {
    const [r] = await this.db.select({ n: count() }).from(emailDeliveries).where(SENT_TODAY);
    return r?.n ?? 0;
  }

  /**
   * Przekazuje wiadomość do wysyłki i zapisuje ją w dzienniku. Nie rzuca błędem dostawcy: nieudaną próbę
   * ponawia kolejka. „deferred” = limit dzienny, wiadomość nie powstała (wywołujący spróbuje później).
   */
  async deliver(kind: MailKind, msg: MailMessage): Promise<DeliverResult> {
    const to = msg.to.trim().toLowerCase();
    const [sup] = await this.db
      .select({ reason: emailSuppressions.reason })
      .from(emailSuppressions)
      .where(eq(emailSuppressions.email, to))
      .limit(1);
    // Reset hasła idzie mimo skargi na spam (osoba sama o niego prosi), ale nie na adres, który nie istnieje.
    if (sup && !(kind === 'password_reset' && sup.reason === 'complaint')) {
      await this.db.insert(emailDeliveries).values({
        kind,
        to,
        subject: msg.subject,
        status: 'suppressed',
        error: sup.reason,
      });
      return 'suppressed';
    }
    if (!MAIL_CRITICAL_KINDS.includes(kind)) {
      const { dailyLimit } = await this.settings.row();
      if (dailyLimit > 0 && (await this.sentToday()) >= Math.floor(dailyLimit * MAIL_SOFT_LIMIT))
        return 'deferred';
    }
    if (this.cfg.NODE_ENV === 'development') this.log.log(`E-mail (${kind}) do ${to}: ${msg.subject}`);
    const [row] = await this.db
      .insert(emailDeliveries)
      .values({ kind, to, subject: msg.subject, text: msg.text, html: msg.html })
      .returning({ id: emailDeliveries.id });
    const id = row!.id;
    try {
      const info = await this.send({ ...msg, to });
      await this.markSent(id, 1, info?.messageId);
      return 'sent';
    } catch (e) {
      const error = (e as Error).message.slice(0, 500);
      this.log.warn(`Nie wysłano e-maila (${kind}), ponowienie z kolejki: ${error}`);
      await this.db.update(emailDeliveries).set({ attempts: 1, error }).where(eq(emailDeliveries.id, id));
      await this.queues.enqueueMail(id);
      return 'queued';
    }
  }

  private async markSent(id: string, attempts: number, messageId?: string) {
    await this.db
      .update(emailDeliveries)
      .set({
        status: 'sent',
        attempts,
        sentAt: new Date(),
        providerId: messageId ? messageId.replace(/^<|>$/g, '') : null,
        error: null,
        text: null,
        html: null,
      })
      .where(eq(emailDeliveries.id, id));
  }

  /** Zadanie kolejki mail: kolejna próba wysłania wiadomości z dziennika. */
  async process(job: Job<MailJob>): Promise<void> {
    const [d] = await this.db
      .select()
      .from(emailDeliveries)
      .where(eq(emailDeliveries.id, job.data.deliveryId))
      .limit(1);
    if (d?.status !== 'queued') return;
    if (d.text === null || d.html === null) {
      await this.db
        .update(emailDeliveries)
        .set({ status: 'failed', error: 'Brak treści do ponowienia' })
        .where(eq(emailDeliveries.id, d.id));
      return;
    }
    const attempts = d.attempts + 1;
    try {
      const info = await this.send({ to: d.to, subject: d.subject, text: d.text, html: d.html });
      await this.markSent(d.id, attempts, info?.messageId);
    } catch (e) {
      const error = (e as Error).message.slice(0, 500);
      const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await this.db
        .update(emailDeliveries)
        .set({ attempts, error, ...(last ? { status: 'failed' as const } : {}) })
        .where(eq(emailDeliveries.id, d.id));
      if (!last) throw new Error(`SMTP: ${error}`);
    }
  }

  /**
   * Sprzątanie dziennika: zadania, które zginęły (restart), wracają do kolejki; treść nieudanych wiadomości
   * po kilku dniach, cały wpis po 90 dniach.
   */
  async sweep(now = new Date()): Promise<number> {
    const day = 86_400_000;
    const stale = await this.db
      .select({ id: emailDeliveries.id })
      .from(emailDeliveries)
      .where(
        and(
          eq(emailDeliveries.status, 'queued'),
          sql`${emailDeliveries.createdAt} < ${new Date(now.getTime() - 15 * 60_000)}`,
        ),
      )
      .limit(500);
    for (const d of stale) await this.queues.enqueueMail(d.id);
    await this.db
      .update(emailDeliveries)
      .set({ text: null, html: null })
      .where(
        and(
          inArray(emailDeliveries.status, ['failed', 'suppressed', 'bounced', 'complained']),
          sql`${emailDeliveries.text} is not null`,
          sql`${emailDeliveries.createdAt} < ${new Date(now.getTime() - MAIL_LIMITS.keepBodyDays * day)}`,
        ),
      );
    await this.db
      .delete(emailDeliveries)
      .where(sql`${emailDeliveries.createdAt} < ${new Date(now.getTime() - MAIL_LIMITS.keepDays * day)}`);
    return stale.length;
  }

  // ---------------------------------------------------------------------------------------------------
  // Treść

  private async template(
    kind: MailTemplateKind,
  ): Promise<{ subject: string; body: string; custom: boolean }> {
    const [t] = await this.db.select().from(emailTemplates).where(eq(emailTemplates.kind, kind)).limit(1);
    const d = MAIL_TEMPLATES[kind];
    return t
      ? { subject: t.subject, body: t.body, custom: true }
      : { subject: d.subject, body: d.body, custom: false };
  }

  /** Wiadomość z szablonu: temat i tekst z panelu, tytuł, przycisk i link zawsze od systemu. */
  async compose(
    kind: MailTemplateKind,
    to: string,
    vars: Record<string, string>,
    link: string,
    extra: { text?: string; html?: string; subject?: string } = {},
  ): Promise<MailMessage> {
    const v = { app: APP_NAME, ...vars };
    const t = await this.template(kind);
    const d = MAIL_TEMPLATES[kind];
    const { footer } = await this.settings.row();
    const body = fillTemplate(t.body, v);
    const subject = (t.custom ? fillTemplate(t.subject, v) : (extra.subject ?? fillTemplate(t.subject, v)))
      .replace(/\s+/g, ' ')
      .slice(0, 150);
    const text = [
      extra.text ? `${body}\n\n${extra.text}` : body,
      `${fillTemplate(d.cta, v)}: ${link}`,
      footer,
    ]
      .filter(Boolean)
      .join('\n\n');
    const html = layout(
      fillTemplate(d.title, v),
      extra.html ? `${paragraphs(body)}<br><br>${extra.html}` : paragraphs(body),
      fillTemplate(d.cta, v),
      link,
      footer,
    );
    return { to, subject, text, html };
  }

  async sendInvitation(to: string, inviter: string, link: string) {
    if (this.cfg.NODE_ENV === 'development') this.log.log(`Zaproszenie dla ${to}: ${link}`);
    return this.deliver('invite', await this.compose('invite', to, { inviter, hours: '72' }, link));
  }

  /** Przypomnienie o kluczach API agenta, które wygasną w ciągu 7 dni. */
  async sendKeyExpiry(to: string, agent: string, keys: { prefix: string; expiresAt: Date }[], link: string) {
    const fmt = new Intl.DateTimeFormat('pl-PL', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'Europe/Warsaw',
    });
    const list = keys.map((k) => `${k.prefix}… wygasa ${fmt.format(k.expiresAt)}`);
    return this.deliver(
      'key_expiry',
      await this.compose('key_expiry', to, { agent }, link, {
        text: list.join('\n'),
        html: list.map(esc).join('<br>'),
      }),
    );
  }

  /** Zbiorczy e-mail o nieprzeczytanych powiadomieniach. */
  async sendNotificationDigest(
    to: string,
    items: { line: string; excerpt: string; href: string }[],
    link: string,
  ) {
    return this.deliver(
      'digest',
      await this.compose('digest', to, { count: String(items.length) }, link, {
        // Jedno powiadomienie: jego treść w temacie (chyba że administrator ustawił własny temat).
        subject: items.length === 1 ? items[0]!.line : undefined,
        text: `${items.map((i) => `• ${i.line}${i.excerpt ? `\n  „${i.excerpt}”` : ''}\n  ${i.href}`).join('\n')}\n\nE-maile wyłączysz w menu powiadomień.`,
        html:
          items
            .map(
              (i) =>
                `<a href="${esc(i.href)}" style="color:#0c66e4;text-decoration:none">${esc(i.line)}</a>${i.excerpt ? `<br><span style="color:#626f86">„${esc(i.excerpt)}”</span>` : ''}`,
            )
            .join('<br><br>') +
          '<br><br><span style="color:#626f86">E-maile wyłączysz w menu powiadomień.</span>',
      }),
    );
  }

  async sendPasswordReset(to: string, link: string) {
    if (this.cfg.NODE_ENV === 'development') this.log.log(`Reset hasła dla ${to}: ${link}`);
    return this.deliver('password_reset', await this.compose('password_reset', to, {}, link));
  }
}
