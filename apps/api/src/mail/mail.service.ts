import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { type AppConfig, CONFIG } from '../config';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const layout = (title: string, body: string, cta: string, link: string) =>
  `<div style="font-family:Inter,Arial,sans-serif;color:#172b4d;max-width:520px">
<h2 style="font-size:20px">${esc(title)}</h2><p>${body}</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#0c66e4;color:#fff;padding:8px 14px;border-radius:3px;text-decoration:none">${esc(cta)}</a></p>
<p style="color:#626f86;font-size:13px">Jeśli przycisk nie działa, skopiuj link: ${esc(link)}</p></div>`;

@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  private readonly transport: Transporter;

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {
    this.transport = createTransport(cfg.SMTP_URL);
  }

  async send(msg: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.cfg.MAIL_FROM, ...msg });
  }

  async sendInvitation(to: string, inviter: string, link: string) {
    if (this.cfg.NODE_ENV === 'development') this.log.log(`Zaproszenie dla ${to}: ${link}`);
    await this.send({
      to,
      subject: `${inviter} zaprasza Cię do Agents Project`,
      text: `${inviter} zaprasza Cię do Agents Project.\nZałóż konto: ${link}\nLink jest ważny 72 godziny.`,
      html: layout(
        'Zaproszenie do Agents Project',
        `${esc(inviter)} zaprasza Cię do zespołu. Link jest ważny 72 godziny.`,
        'Załóż konto',
        link,
      ),
    });
  }

  async sendPasswordReset(to: string, link: string) {
    if (this.cfg.NODE_ENV === 'development') this.log.log(`Reset hasła dla ${to}: ${link}`);
    await this.send({
      to,
      subject: 'Reset hasła w Agents Project',
      text: `Ustaw nowe hasło: ${link}\nLink jest ważny 1 godzinę. Jeśli to nie Ty, zignoruj tę wiadomość.`,
      html: layout(
        'Reset hasła',
        'Link jest ważny 1 godzinę. Jeśli to nie Ty, zignoruj tę wiadomość.',
        'Ustaw nowe hasło',
        link,
      ),
    });
  }
}
