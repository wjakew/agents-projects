import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { type Db, type DbOrTx, mailSettings } from '@ap/db';
import { MAIL_PRESET_INFO, type MailPreset, type MailSecurity, type MailSettingsDto } from '@ap/shared';
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { createTransport, type Transporter } from 'nodemailer';
import { newToken } from '../common/crypto';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { isoOrNull } from '../work/common';

export type MailSettingsRow = typeof mailSettings.$inferSelect;
const ROW_ID = 1;
/** Inne procesy (worker) widzą zmianę ustawień najpóźniej po tym czasie. */
const CACHE_MS = 30_000;

/** AES-256-GCM z kluczem z API_KEY_PEPPER (osobny kontekst HKDF niż TOTP i APNs). */
const boxKey = (pepper: string) => Buffer.from(hkdfSync('sha256', pepper, 'ap-mail', 'smtp-password-v1', 32));
export function sealSecret(pepper: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', boxKey(pepper), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct]
    .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
    .join('.');
}
export function openSecret(pepper: string, sealed: string): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Nieznany format zapisanego hasła SMTP');
  const d = createDecipheriv('aes-256-gcm', boxKey(pepper), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/** „Agents Project <no-reply@x.pl>” → nazwa i adres. */
export function parseFrom(from: string): { name: string; address: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (m) return { name: m[1]!.trim(), address: m[2]!.trim() };
  return { name: '', address: from.trim() };
}

export interface ResolvedMail {
  transport: Transporter;
  from: { name: string; address: string };
  replyTo: string | null;
  footer: string | null;
}

/** Ustawienia dostawcy e-mail (jeden wiersz) i transport SMTP z nich zbudowany. */
@Injectable()
export class MailSettingsService {
  private cache: { at: number; mail: ResolvedMail } | null = null;

  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  async row(tx: DbOrTx = this.db): Promise<MailSettingsRow> {
    const [r] = await tx.select().from(mailSettings).where(eq(mailSettings.id, ROW_ID)).limit(1);
    if (r) return r;
    await tx.insert(mailSettings).values({ id: ROW_ID, webhookSecret: newToken() }).onConflictDoNothing();
    const [created] = await tx.select().from(mailSettings).where(eq(mailSettings.id, ROW_ID)).limit(1);
    return created!;
  }

  /** Czy wysyłka idzie przez SMTP_URL ze środowiska (brak ustawień w panelu). */
  static usesEnv(r: MailSettingsRow): boolean {
    return r.preset === 'env' || !r.host;
  }

  dto(r: MailSettingsRow): MailSettingsDto {
    const env = parseFrom(this.cfg.MAIL_FROM);
    const preset = r.preset as MailPreset;
    const webhook = preset !== 'env' && MAIL_PRESET_INFO[preset]?.webhook;
    return {
      preset,
      host: r.host,
      port: r.port,
      security: r.security as MailSecurity,
      username: r.username,
      hasPassword: !!r.passwordEnc,
      fromName: r.fromName ?? (env.name || 'Agents Project'),
      fromAddress: r.fromAddress ?? env.address,
      replyTo: r.replyTo,
      dailyLimit: r.dailyLimit,
      footer: r.footer,
      webhookUrl: webhook ? `${this.cfg.WEB_ORIGIN}/api/v1/mail/webhooks/${preset}/${r.webhookSecret}` : null,
      lastTestAt: isoOrNull(r.lastTestAt),
      lastTestOk: r.lastTestOk,
      lastError: r.lastError,
      updatedAt: isoOrNull(r.updatedAt),
    };
  }

  /** Transport i nadawca do wysyłki. Bez ustawień w panelu: SMTP_URL i MAIL_FROM. */
  async resolve(): Promise<ResolvedMail> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.mail;
    const mail = this.build(await this.row());
    this.cache?.mail.transport.close();
    this.cache = { at: Date.now(), mail };
    return mail;
  }

  /** Po zapisie ustawień: następna wysyłka zbuduje transport od nowa. */
  invalidate() {
    this.cache?.mail.transport.close();
    this.cache = null;
  }

  build(r: MailSettingsRow): ResolvedMail {
    const env = parseFrom(this.cfg.MAIL_FROM);
    const from = {
      name: r.fromName ?? env.name,
      address: r.fromAddress ?? env.address,
    };
    const timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
    const transport = MailSettingsService.usesEnv(r)
      ? createTransport(this.cfg.SMTP_URL)
      : createTransport({
          host: r.host!,
          port: r.port ?? 587,
          secure: r.security === 'tls',
          requireTLS: r.security === 'starttls',
          ignoreTLS: r.security === 'none',
          auth: r.username
            ? {
                user: r.username,
                pass: r.passwordEnc ? openSecret(this.cfg.API_KEY_PEPPER, r.passwordEnc) : '',
              }
            : undefined,
          ...timeouts,
        });
    return { transport, from, replyTo: r.replyTo, footer: r.footer };
  }
}
