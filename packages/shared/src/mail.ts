import { z } from 'zod';
import { NOTIFICATION_TYPES, type NotificationType } from './collab';
import { emailSchema } from './credentials';

/*
 * Administracja → Poczta i powiadomienia (ADR-023): dostawca e-mail w panelu (SMTP, domyślnie Brevo Free),
 * dziennik wysyłek z ponowieniami, blokady adresów po zwrotach, zasady kanałów powiadomień i szablony treści.
 */

export const APP_NAME = 'Agents Project';

/** Gotowe ustawienia: wybór wypełnia pola formularza; „env” = SMTP_URL i MAIL_FROM ze zmiennych środowiska. */
export const MAIL_PRESETS = ['env', 'brevo', 'resend', 'ses', 'smtp', 'mailpit'] as const;
export type MailPreset = (typeof MAIL_PRESETS)[number];
export const MAIL_SECURITY = ['starttls', 'tls', 'none'] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number];

export interface MailPresetInfo {
  label: string;
  hint: string;
  host: string;
  port: number;
  security: MailSecurity;
  username: string;
  /** Darmowy limit dzienny (0 = bez limitu po naszej stronie). */
  dailyLimit: number;
  /** Selektory DKIM do sprawdzenia w DNS. */
  dkimSelectors: string[];
  /** Czy dostawca wysyła zwroty i skargi na nasz webhook (v1: tylko Brevo). */
  webhook: boolean;
}
export const MAIL_PRESET_INFO: Record<Exclude<MailPreset, 'env'>, MailPresetInfo> = {
  brevo: {
    label: 'Brevo',
    hint: 'Darmowy, 300 dziennie, UE',
    host: 'smtp-relay.brevo.com',
    port: 587,
    security: 'starttls',
    username: '',
    dailyLimit: 300,
    dkimSelectors: ['brevo1', 'brevo2', 'mail'],
    webhook: true,
  },
  resend: {
    label: 'Resend',
    hint: 'Darmowy, 100 dziennie',
    host: 'smtp.resend.com',
    port: 465,
    security: 'tls',
    username: 'resend',
    dailyLimit: 100,
    dkimSelectors: ['resend'],
    webhook: false,
  },
  ses: {
    label: 'Amazon SES',
    hint: '0,10 USD za 1000',
    host: 'email-smtp.eu-central-1.amazonaws.com',
    port: 587,
    security: 'starttls',
    username: '',
    dailyLimit: 0,
    dkimSelectors: [],
    webhook: false,
  },
  smtp: {
    label: 'Własny SMTP',
    hint: 'Dowolny serwer',
    host: '',
    port: 587,
    security: 'starttls',
    username: '',
    dailyLimit: 0,
    dkimSelectors: [],
    webhook: false,
  },
  mailpit: {
    label: 'Mailpit',
    hint: 'Tylko lokalnie',
    host: 'localhost',
    port: 1025,
    security: 'none',
    username: '',
    dailyLimit: 0,
    dkimSelectors: [],
    webhook: false,
  },
};

/** Rodzaje wiadomości wysyłanych przez system. */
export const MAIL_KINDS = ['invite', 'password_reset', 'digest', 'key_expiry', 'test'] as const;
export type MailKind = (typeof MAIL_KINDS)[number];
export const MAIL_KIND_LABELS: Record<MailKind, string> = {
  invite: 'Zaproszenie',
  password_reset: 'Reset hasła',
  digest: 'E-mail zbiorczy',
  key_expiry: 'Klucze API',
  test: 'Test',
};
/** Te idą zawsze, nawet po przekroczeniu limitu dziennego (bez nich ktoś nie wejdzie do aplikacji). */
export const MAIL_CRITICAL_KINDS: readonly MailKind[] = ['invite', 'password_reset', 'test'];
/** Przy takim zużyciu limitu dziennego wiadomości niekrytyczne czekają do północy. */
export const MAIL_SOFT_LIMIT = 0.9;

export const MAIL_DELIVERY_STATUSES = [
  'queued',
  'sent',
  'failed',
  'suppressed',
  'bounced',
  'complained',
] as const;
export type MailDeliveryStatus = (typeof MAIL_DELIVERY_STATUSES)[number];
export const MAIL_DELIVERY_STATUS_LABELS: Record<MailDeliveryStatus, string> = {
  queued: 'W kolejce',
  sent: 'Wysłano',
  failed: 'Nie wysłano',
  suppressed: 'Zablokowany adres',
  bounced: 'Zwrot',
  complained: 'Zgłoszony jako spam',
};

export const MAIL_SUPPRESSION_REASONS = ['hard_bounce', 'complaint', 'manual'] as const;
export type MailSuppressionReason = (typeof MAIL_SUPPRESSION_REASONS)[number];
export const MAIL_SUPPRESSION_LABELS: Record<MailSuppressionReason, string> = {
  hard_bounce: 'Zwrot twardy',
  complaint: 'Zgłoszenie spamu',
  manual: 'Ręcznie',
};

export const MAIL_LIMITS = {
  /** Próby wysłania jednej wiadomości (pierwsza od razu, kolejne z kolejki). */
  attempts: 5,
  /** Historia wysyłek w dzienniku. */
  keepDays: 90,
  /** Treść nieudanej wiadomości (do ponowienia) przechowujemy tyle dni; potem zostaje sam temat. */
  keepBodyDays: 3,
  subjectMax: 200,
  bodyMax: 2000,
  footerMax: 500,
} as const;

/** Zdarzenia audytu poczty (tabela events). */
export const MAIL_EVENT_TYPES = [
  'mail.settings.updated',
  'mail.settings.tested',
  'mail.suppression.added',
  'mail.suppression.removed',
  'mail.delivery.retried',
  'mail.template.updated',
  'mail.template.reset',
  'notification_policy.updated',
] as const;
export type MailEventType = (typeof MAIL_EVENT_TYPES)[number];

// ---------------------------------------------------------------------------------------------------------
// Szablony

export const MAIL_TEMPLATE_KINDS = ['invite', 'password_reset', 'digest', 'key_expiry'] as const;
export type MailTemplateKind = (typeof MAIL_TEMPLATE_KINDS)[number];
export interface MailTemplateInfo {
  label: string;
  /** Zmienne z przykładowymi wartościami (podgląd w panelu). */
  vars: Record<string, string>;
  subject: string;
  body: string;
  /** Tytuł nad treścią i napis na przycisku: stałe, ustawia je system. */
  title: string;
  cta: string;
}
export const MAIL_TEMPLATES: Record<MailTemplateKind, MailTemplateInfo> = {
  invite: {
    label: 'Zaproszenie',
    vars: { app: APP_NAME, inviter: 'Anna Nowak', hours: '72' },
    subject: '{{inviter}} zaprasza Cię do {{app}}',
    body: '{{inviter}} zaprasza Cię do zespołu. Link jest ważny {{hours}} godziny.',
    title: 'Zaproszenie do {{app}}',
    cta: 'Załóż konto',
  },
  password_reset: {
    label: 'Reset hasła',
    vars: { app: APP_NAME },
    subject: 'Reset hasła w {{app}}',
    body: 'Link jest ważny 1 godzinę. Jeśli to nie Ty, zignoruj tę wiadomość.',
    title: 'Reset hasła',
    cta: 'Ustaw nowe hasło',
  },
  digest: {
    label: 'E-mail zbiorczy',
    vars: { app: APP_NAME, count: '3' },
    subject: 'Nowe powiadomienia w {{app}} ({{count}})',
    body: 'Masz nieprzeczytane powiadomienia:',
    title: 'Nowe powiadomienia ({{count}})',
    cta: 'Otwórz aplikację',
  },
  key_expiry: {
    label: 'Wygasające klucze API',
    vars: { app: APP_NAME, agent: 'Hermes' },
    subject: 'Klucze API agenta {{agent}} wkrótce wygasną',
    body: 'Po wygaśnięciu agent dostanie odpowiedź 401. Wygeneruj nowy klucz albo zrób rotację.',
    title: 'Klucze agenta {{agent}} wkrótce wygasną',
    cta: 'Otwórz agenta',
  },
};

/** Podstawia {{zmienne}}; nieznane zostają bez zmian. Wynik to zwykły tekst (escapowanie robi układ HTML). */
export function fillTemplate(s: string, vars: Record<string, string>): string {
  return s.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => vars[k] ?? m);
}

// ---------------------------------------------------------------------------------------------------------
// Wejście

const optText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: najwyżej ${max} znaków`)
    .transform((v) => v || null)
    .nullable()
    .optional();

export const updateMailSettingsSchema = z
  .object({
    preset: z.enum(MAIL_PRESETS, { error: 'Nieznany dostawca' }).optional(),
    host: z
      .string()
      .trim()
      .max(255)
      .regex(/^[A-Za-z0-9.-]*$/, 'Podaj nazwę serwera, np. smtp-relay.brevo.com')
      .optional(),
    port: z.coerce
      .number({ error: 'Port to liczba' })
      .int('Port to liczba')
      .min(1, 'Port od 1 do 65535')
      .max(65535, 'Port od 1 do 65535')
      .optional(),
    security: z.enum(MAIL_SECURITY, { error: 'Nieznany rodzaj szyfrowania' }).optional(),
    username: z.string().trim().max(255).optional(),
    /** Puste albo brak = bez zmiany; null = usuń zapisane hasło. */
    password: z.string().max(1000).nullable().optional(),
    fromName: z.string().trim().min(1, 'Podaj nazwę nadawcy').max(100).optional(),
    fromAddress: emailSchema.optional(),
    replyTo: z.union([emailSchema, z.literal('').transform(() => null), z.null()]).optional(),
    /** 0 = bez limitu. */
    dailyLimit: z.coerce
      .number({ error: 'Limit to liczba' })
      .int('Limit to liczba całkowita')
      .min(0, 'Limit nie może być ujemny')
      .max(1_000_000)
      .optional(),
    footer: optText(MAIL_LIMITS.footerMax, 'Stopka'),
  })
  .superRefine((v, ctx) => {
    if (v.preset && v.preset !== 'env' && v.host !== undefined && !v.host)
      ctx.addIssue({ code: 'custom', path: ['host'], message: 'Podaj serwer SMTP' });
  });
export type UpdateMailSettingsInput = z.infer<typeof updateMailSettingsSchema>;

export const mailSuppressionSchema = z.object({ email: emailSchema });
export type MailSuppressionInput = z.infer<typeof mailSuppressionSchema>;

export const mailDeliveryQuerySchema = z.object({
  status: z.enum(MAIL_DELIVERY_STATUSES).optional(),
  /** problem = failed, suppressed, bounced, complained. */
  filter: z.enum(['all', 'problem', 'queued']).optional(),
  kind: z.enum(MAIL_KINDS).optional(),
  q: z.string().trim().max(200).optional(),
  before: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type MailDeliveryQuery = z.infer<typeof mailDeliveryQuerySchema>;

export const updateMailTemplateSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(1, 'Podaj temat')
    .max(MAIL_LIMITS.subjectMax, `Temat: najwyżej ${MAIL_LIMITS.subjectMax} znaków`),
  body: z
    .string()
    .trim()
    .min(1, 'Podaj treść')
    .max(MAIL_LIMITS.bodyMax, `Treść: najwyżej ${MAIL_LIMITS.bodyMax} znaków`),
});
export type UpdateMailTemplateInput = z.infer<typeof updateMailTemplateSchema>;

// ---------------------------------------------------------------------------------------------------------
// Zasady powiadomień

export const DIGEST_DELAYS_MIN = [5, 15, 60, 1440] as const;
export interface NotificationChannelRule {
  /** Domyślnie włączone dla osób, które nie zmieniły ustawień. */
  email: boolean;
  push: boolean;
  /** Obowiązkowe: osoba nie może zmienić (dostaje według ustawienia organizacji). */
  locked: boolean;
}
export type NotificationChannels = Record<NotificationType, NotificationChannelRule>;
export const DEFAULT_NOTIFICATION_CHANNELS: NotificationChannels = {
  mention: { email: true, push: true, locked: false },
  assigned: { email: true, push: true, locked: false },
  comment: { email: true, push: true, locked: false },
  proposal: { email: true, push: true, locked: false },
  proposal_decided: { email: true, push: true, locked: false },
};
export const NOTIFICATION_TYPE_NAMES: Record<NotificationType, string> = {
  mention: 'Wzmianka',
  assigned: 'Przypisanie zadania',
  comment: 'Komentarz pod moim obiektem',
  proposal: 'Propozycja agenta do rozpatrzenia',
  proposal_decided: 'Decyzja o mojej propozycji',
};

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Godzina w formacie GG:MM');
const rule = z.object({ email: z.boolean(), push: z.boolean(), locked: z.boolean() });
export const updateNotificationPolicySchema = z.object({
  channels: z
    .object(
      Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t, rule])) as Record<NotificationType, typeof rule>,
    )
    .optional(),
  digestDelayMin: z
    .number()
    .refine((v) => (DIGEST_DELAYS_MIN as readonly number[]).includes(v), 'Wybierz 5, 15, 60 albo 1440 minut')
    .optional(),
  quietHours: z
    .object({ start: hhmm, end: hhmm })
    .refine((v) => v.start !== v.end, 'Początek i koniec ciszy muszą się różnić')
    .nullable()
    .optional(),
});
export type UpdateNotificationPolicyInput = z.infer<typeof updateNotificationPolicySchema>;

// ---------------------------------------------------------------------------------------------------------
// Odpowiedzi

export interface MailSettingsDto {
  preset: MailPreset;
  host: string | null;
  port: number | null;
  security: MailSecurity;
  username: string | null;
  /** Czy hasło jest zapisane (samo hasło nigdy nie wraca). */
  hasPassword: boolean;
  fromName: string;
  fromAddress: string;
  replyTo: string | null;
  dailyLimit: number;
  footer: string | null;
  /** Adres do wklejenia u dostawcy (null, gdy dostawca nie wysyła zwrotów). */
  webhookUrl: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
  updatedAt: string | null;
}

export interface MailOverviewDto {
  settings: MailSettingsDto;
  /** Wysłane dziś (strefa Europe/Warsaw). */
  sentToday: number;
  last7Days: { sent: number; problems: number; queued: number };
  suppressions: number;
}

export type DnsCheck = 'ok' | 'missing' | 'unknown';
export interface MailDnsDto {
  domain: string;
  spf: DnsCheck;
  dkim: DnsCheck;
  dmarc: DnsCheck;
}

export interface MailTestResultDto {
  ok: boolean;
  error: string | null;
  ms: number;
  settings: MailSettingsDto;
}

export interface MailDeliveryDto {
  id: string;
  kind: MailKind;
  to: string;
  subject: string;
  status: MailDeliveryStatus;
  attempts: number;
  providerId: string | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
  eventAt: string | null;
  /** Ponowienie możliwe: nieudana wiadomość, której treść jeszcze przechowujemy. */
  canRetry: boolean;
}
export interface MailDeliveryPageDto {
  items: MailDeliveryDto[];
  nextBefore: string | null;
}

export interface MailSuppressionDto {
  email: string;
  reason: MailSuppressionReason;
  detail: string | null;
  createdAt: string;
}

export interface MailTemplateDto {
  kind: MailTemplateKind;
  subject: string;
  body: string;
  custom: boolean;
  updatedAt: string | null;
}
export interface MailTemplatesDto {
  templates: MailTemplateDto[];
  footer: string | null;
}

export interface NotificationPolicyDto {
  channels: NotificationChannels;
  digestDelayMin: number;
  quietHours: { start: string; end: string } | null;
  timeZone: string;
  updatedAt: string | null;
}

/** Preferencje e-mail osoby: typy z informacją, czy są obowiązkowe. */
export interface EmailPreferenceDto {
  type: NotificationType;
  enabled: boolean;
  locked: boolean;
}
