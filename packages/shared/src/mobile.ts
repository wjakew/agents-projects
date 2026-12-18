import { z } from 'zod';
import { NOTIFICATION_TYPES, type NotificationType } from './collab';
import { emailSchema, recoveryCodeSchema, totpCodeSchema } from './credentials';
import type { MeDto } from './index';

/*
 * Aplikacja mobilna iOS (ADR-022): połączenie z serwerem, logowanie z TOTP, sesje związane z urządzeniem
 * (DPoP), urządzenia i push oraz panel Administracja → Aplikacja. Aplikacja korzysta poza tym z tego samego
 * REST /api/v1 co przeglądarka.
 */

/** Prefiksy sekretów: AuthGuard rozpoznaje po nich rodzaj tokenu (agent `ap_live_` jest w agents.ts). */
export const MOBILE_PREFIXES = {
  appKey: 'ap_app_',
  access: 'ap_mat_',
  refresh: 'ap_mrt_',
  mfaTicket: 'ap_mfa_',
  pushId: 'ap_psh_',
} as const;

/** Wartość pola `service` w wizytówce serwera: aplikacja sprawdza, że rozmawia z Agents Project. */
export const MOBILE_SERVICE_ID = 'agents-project';
/** Nazwa instancji, dopóki administrator nie ustawi własnej. */
export const MOBILE_DEFAULT_NAME = 'Agents Project';
/** Obsługiwane wersje API (aplikacja wybiera najwyższą wspólną). */
export const MOBILE_API_VERSIONS = ['v1'] as const;

export const MOBILE_LIMITS = {
  /** Access token. */
  accessTtlSec: 15 * 60,
  /** Bilet drugiego kroku logowania. */
  mfaTicketTtlSec: 5 * 60,
  /** Jak dawno musiało być ostatnie potwierdzenie TOTP przed operacją wrażliwą. */
  stepUpMaxAgeSec: 10 * 60,
  /** Dopuszczalna różnica `iat` dowodu DPoP względem zegara serwera. */
  dpopSkewSec: 60,
  /** Okres przejściowy przy rotacji klucza aplikacji (domyślny i najdłuższy). */
  keyGraceDaysDefault: 7,
  keyGraceDaysMax: 30,
  /** Wylogowanie po bezczynności (dni). */
  idleDaysDefault: 30,
  idleDaysMax: 365,
  /** Bezwzględny limit sesji (dni); 0 = bez limitu. */
  maxDaysDefault: 180,
  maxDaysMax: 3650,
  /** Treść powiadomienia dla rozszerzenia jest dostępna tyle godzin. */
  pushContentTtlHours: 24,
  /** Przypięte skróty SPKI certyfikatu. */
  pinnedSpkiMax: 5,
  nameMax: 80,
  replyMax: 10_000,
} as const;

/** prywatny: Apple widzi tylko „Nowe powiadomienie”; title: typ i klucz obiektu; full: tytuł i fragment. */
export const PUSH_CONTENT_MODES = ['private', 'title', 'full'] as const;
export type PushContentMode = (typeof PUSH_CONTENT_MODES)[number];
export const PUSH_CONTENT_MODE_LABELS: Record<PushContentMode, string> = {
  private: 'Prywatny: treść pobiera aplikacja (zalecane)',
  title: 'Tytuł: typ powiadomienia i klucz obiektu',
  full: 'Pełny: tytuł i fragment treści',
};

/** Droga powiadomień push (ADR-031): bezpośrednio do APNs albo przez przekaźnik push wydawcy. */
export const PUSH_MODES = ['direct', 'relay'] as const;
export type PushMode = (typeof PUSH_MODES)[number];
export const PUSH_MODE_LABELS: Record<PushMode, string> = {
  direct: 'Bezpośrednio do Apple (klucz .p8)',
  relay: 'Przez przekaźnik push',
};

export const APNS_ENVIRONMENTS = ['sandbox', 'production'] as const;
export type ApnsEnvironment = (typeof APNS_ENVIRONMENTS)[number];

/** Akcje dostępne prosto z powiadomienia na ekranie blokady. */
export const NOTIFICATION_ACTIONS = ['read', 'reply', 'accept', 'reject'] as const;
export type NotificationAction = (typeof NOTIFICATION_ACTIONS)[number];

/** Zdarzenia audytu aplikacji mobilnej (tabela events). */
export const MOBILE_EVENT_TYPES = [
  'mobile.app_key.created',
  'mobile.app_key.rotated',
  'mobile.app_key.revoked',
  'mobile.app_key.expired',
  'mobile.settings.updated',
  'mobile.push_credentials.updated',
  'mobile.push_credentials.removed',
  'mobile.push_credentials.tested',
  'mobile.push_relay.updated',
  'mobile.push_relay.removed',
  'mobile.push_mode.updated',
  'mobile.device.registered',
  'mobile.device.revoked',
  'mobile.device.push_enabled',
  'mobile.device.push_disabled',
  'mobile.session.step_up',
  'mobile.session.reuse_detected',
] as const;
export type MobileEventType = (typeof MOBILE_EVENT_TYPES)[number];

// ---------------------------------------------------------------------------------------------------------
// Wersje aplikacji

const SEMVER = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

export const appVersionSchema = z
  .string({ error: 'Podaj wersję aplikacji' })
  .trim()
  .regex(SEMVER, 'Wersja ma postać 1.2.3');

/** Porównuje wersje x.y.z: wynik ujemny, zero albo dodatni. Niepoprawna wersja jest najniższa. */
export function compareAppVersions(a: string, b: string): number {
  const pa = SEMVER.exec(a.trim());
  const pb = SEMVER.exec(b.trim());
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  return 0;
}

/** Nagłówek `X-App-Version: 1.0.0 (42)` → { version, build }; null, gdy nieczytelny. */
export function parseAppVersionHeader(
  v: string | undefined | null,
): { version: string; build: number | null } | null {
  const m = /^\s*(\d+\.\d+\.\d+)\s*(?:\((\d{1,9})\))?\s*$/.exec(v ?? '');
  if (!m || !SEMVER.test(m[1]!)) return null;
  return { version: m[1]!, build: m[2] ? Number(m[2]) : null };
}

// ---------------------------------------------------------------------------------------------------------
// Kod QR z panelu administratora: adres serwera i klucz aplikacji

export const CONNECT_URI_SCHEME = 'agentsproject:';

/** agentsproject://connect?server=https%3A%2F%2Fprojekty.firma.pl&key=ap_app_… */
export function buildConnectUri(serverUrl: string, appKey: string): string {
  const p = new URLSearchParams({ server: serverUrl, key: appKey });
  return `${CONNECT_URI_SCHEME}//connect?${p.toString()}`;
}

/** Odczyt kodu QR; null, gdy to nie kod połączenia albo serwer nie jest https (poza localhost). */
export function parseConnectUri(uri: string): { server: string; key: string } | null {
  let u: URL;
  try {
    u = new URL(uri.trim());
  } catch {
    return null;
  }
  if (u.protocol !== CONNECT_URI_SCHEME || u.host !== 'connect') return null;
  const server = normalizeServerUrl(u.searchParams.get('server') ?? '');
  const key = u.searchParams.get('key') ?? '';
  if (!server || !key.startsWith(MOBILE_PREFIXES.appKey)) return null;
  return { server, key };
}

/**
 * Adres wpisany przez użytkownika → bazowy URL serwera: dopisuje https://, usuwa ścieżkę i końcowy ukośnik.
 * http:// tylko dla localhost i adresów .localhost (praca nad serwerem); null, gdy adres jest nieczytelny.
 */
export function normalizeServerUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.username || u.password || !u.hostname) return null;
  const local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost') || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
  return `${u.protocol}//${u.host}`;
}

// ---------------------------------------------------------------------------------------------------------
// Wejście: połączenie i logowanie

const b64url = (len: number, msg: string) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${len}}$`), msg);

/** Publiczny klucz DPoP urządzenia (P-256 z Secure Enclave) jako JWK. */
export const dpopJwkSchema = z
  .object({
    kty: z.literal('EC', { error: 'Klucz urządzenia musi być typu EC' }),
    crv: z.literal('P-256', { error: 'Klucz urządzenia musi używać krzywej P-256' }),
    x: b64url(43, 'Nieprawidłowy klucz urządzenia'),
    y: b64url(43, 'Nieprawidłowy klucz urządzenia'),
  })
  .strict();
export type DpopJwk = z.infer<typeof dpopJwkSchema>;

const shortText = (label: string) =>
  z
    .string({ error: `Podaj ${label}` })
    .trim()
    .min(1, `Podaj ${label}`)
    .max(MOBILE_LIMITS.nameMax, `Pole ${label} może mieć najwyżej ${MOBILE_LIMITS.nameMax} znaków`);

export const mobileDeviceInfoSchema = z.object({
  /** Nazwa nadana przez użytkownika w iOS (np. „iPhone (Kuba)”). */
  name: shortText('nazwę urządzenia'),
  /** Identyfikator modelu, np. iPhone17,1. */
  model: shortText('model urządzenia'),
  osVersion: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+){0,2}$/, 'Nieprawidłowa wersja systemu'),
  appVersion: appVersionSchema,
});
export type MobileDeviceInfo = z.infer<typeof mobileDeviceInfoSchema>;

/**
 * Poświadczenie App Attest (wymagane, gdy włączono je w zasadach). clientDataHash podany do attestKey to
 * SHA-256 z tekstu `${challenge}.${jkt}`: poświadczenie dotyczy tego wyzwania i tego klucza DPoP.
 */
export const appAttestationSchema = z
  .object({
    /** Wyzwanie z POST /mobile/attest/challenge (jednorazowe, 5 minut). */
    challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Nieprawidłowe wyzwanie, pobierz nowe'),
    /** keyId z DCAppAttestService.generateKey (base64). */
    keyId: z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'Nieprawidłowy identyfikator klucza App Attest'),
    /** Obiekt poświadczenia z attestKey (CBOR, base64). */
    attestation: z
      .string()
      .min(1)
      .max(16_000, 'Poświadczenie urządzenia jest zbyt duże')
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Poświadczenie musi być w base64'),
  })
  .strict();
export type AppAttestationInput = z.infer<typeof appAttestationSchema>;

/** Identyfikator aplikacji Apple: Team ID, kropka, Bundle ID. */
export const appleAppIdSchema = z
  .string()
  .trim()
  .max(170)
  .regex(
    /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,
    'Podaj Team ID i Bundle ID, np. ABCDE12345.pl.firma.agents',
  );

export const mobileLoginSchema = z.object({
  email: emailSchema,
  password: z.string({ error: 'Podaj hasło' }).min(1, 'Podaj hasło').max(128),
  device: mobileDeviceInfoSchema,
  dpopJwk: dpopJwkSchema,
  attestation: appAttestationSchema.optional(),
});
export type MobileLoginInput = z.infer<typeof mobileLoginSchema>;

const mfaTicketSchema = z
  .string({ error: 'Brak biletu logowania, zaloguj się ponownie' })
  .startsWith(MOBILE_PREFIXES.mfaTicket, 'Nieprawidłowy bilet logowania, zaloguj się ponownie')
  .max(200);

/** Drugi krok logowania: bilet z pierwszego kroku i kod z aplikacji albo kod zapasowy. */
export const mobileLoginTotpSchema = z.union(
  [
    z.object({ mfaTicket: mfaTicketSchema, code: totpCodeSchema }).strict(),
    z.object({ mfaTicket: mfaTicketSchema, recoveryCode: recoveryCodeSchema }).strict(),
  ],
  { error: 'Podaj kod z aplikacji albo kod zapasowy' },
);
export type MobileLoginTotpInput = z.infer<typeof mobileLoginTotpSchema>;

export const mobileRefreshSchema = z.object({
  refreshToken: z
    .string({ error: 'Brak tokenu odświeżania' })
    .startsWith(MOBILE_PREFIXES.refresh, 'Nieprawidłowy token odświeżania')
    .max(200),
});
export type MobileRefreshInput = z.infer<typeof mobileRefreshSchema>;

export const mobileStepUpSchema = z.object({ code: totpCodeSchema });
export type MobileStepUpInput = z.infer<typeof mobileStepUpSchema>;

// ---------------------------------------------------------------------------------------------------------
// Wejście: urządzenie i powiadomienia

export const pushTokenSchema = z.object({
  /** Token urządzenia z APNs w zapisie szesnastkowym. */
  token: z
    .string({ error: 'Brak tokenu powiadomień' })
    .trim()
    .toLowerCase()
    .regex(/^[0-9a-f]{64,200}$/, 'Nieprawidłowy token powiadomień'),
  environment: z.enum(APNS_ENVIRONMENTS, { error: 'Środowisko APNs to sandbox albo production' }),
});
export type PushTokenInput = z.infer<typeof pushTokenSchema>;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const quietHoursSchema = z.object({
  start: z.string().regex(HHMM, 'Godzina w formacie GG:MM'),
  end: z.string().regex(HHMM, 'Godzina w formacie GG:MM'),
  /** Strefa IANA telefonu, np. Europe/Warsaw. */
  timeZone: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/, 'Nieprawidłowa strefa czasowa'),
});
export type QuietHours = z.infer<typeof quietHoursSchema>;

export const devicePreferencesSchema = z
  .object({
    name: shortText('nazwę urządzenia').optional(),
    /** Typy powiadomień wysyłane jako push; pusta lista = żadne. */
    pushTypes: z.array(z.enum(NOTIFICATION_TYPES)).max(NOTIFICATION_TYPES.length).optional(),
    quietHours: quietHoursSchema.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { error: 'Brak zmian do zapisania' });
export type DevicePreferencesInput = z.infer<typeof devicePreferencesSchema>;

export const notificationActionSchema = z.discriminatedUnion(
  'action',
  [
    z.object({ action: z.literal('read') }).strict(),
    z
      .object({
        action: z.literal('reply'),
        body: z
          .string({ error: 'Wpisz odpowiedź' })
          .trim()
          .min(1, 'Wpisz odpowiedź')
          .max(MOBILE_LIMITS.replyMax, `Odpowiedź może mieć najwyżej ${MOBILE_LIMITS.replyMax} znaków`),
      })
      .strict(),
    z.object({ action: z.literal('accept') }).strict(),
    z.object({ action: z.literal('reject'), reason: z.string().trim().max(2000).optional() }).strict(),
  ],
  { error: 'Nieznana akcja powiadomienia' },
);
export type NotificationActionInput = z.infer<typeof notificationActionSchema>;

// ---------------------------------------------------------------------------------------------------------
// Wejście: Administracja → Aplikacja

export const createAppKeySchema = z.object({
  name: shortText('nazwę klucza'),
  /** Data wygaśnięcia; brak = bezterminowo (do odwołania). */
  expiresAt: z.iso.datetime({ offset: true, error: 'Nieprawidłowa data wygaśnięcia' }).nullable().optional(),
});
export type CreateAppKeyInput = z.infer<typeof createAppKeySchema>;

export const rotateAppKeySchema = z.object({
  graceDays: z
    .number({ error: 'Podaj liczbę dni' })
    .int('Podaj pełne dni')
    .min(0, 'Okres przejściowy nie może być ujemny')
    .max(MOBILE_LIMITS.keyGraceDaysMax, `Okres przejściowy to najwyżej ${MOBILE_LIMITS.keyGraceDaysMax} dni`)
    .default(MOBILE_LIMITS.keyGraceDaysDefault),
});
export type RotateAppKeyInput = z.infer<typeof rotateAppKeySchema>;

export const revokeAppKeySchema = z.object({
  /** Wyloguj też urządzenia zarejestrowane tym kluczem. */
  revokeDevices: z.boolean().default(false),
});
export type RevokeAppKeyInput = z.infer<typeof revokeAppKeySchema>;

const days = (label: string, min: number, max: number) =>
  z
    .number({ error: `Podaj ${label}` })
    .int('Podaj pełne dni')
    .min(min, `Najmniej ${min} dni`)
    .max(max, `Najwyżej ${max} dni`);

export const updateMobileSettingsSchema = z
  .object({
    /** Nazwa instancji pokazywana w aplikacji przed logowaniem. */
    name: shortText('nazwę instancji').optional(),
    enabled: z.boolean().optional(),
    minAppVersion: appVersionSchema.optional(),
    idleDays: days('liczbę dni bezczynności', 1, MOBILE_LIMITS.idleDaysMax).optional(),
    /** 0 = bez bezwzględnego limitu. */
    maxDays: days('limit sesji', 0, MOBILE_LIMITS.maxDaysMax).optional(),
    requireBiometric: z.boolean().optional(),
    requireAttest: z.boolean().optional(),
    /** null = usuń. Bez niego nie da się wymagać App Attest. */
    appId: appleAppIdSchema.nullable().optional(),
    pushContentMode: z.enum(PUSH_CONTENT_MODES, { error: 'Nieznany tryb treści powiadomień' }).optional(),
    /** Skróty SHA-256 klucza publicznego certyfikatu (base64); pusta lista = bez przypinania. */
    pinnedSpki: z
      .array(z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'Skrót SPKI to SHA-256 w base64 (44 znaki)'))
      .max(MOBILE_LIMITS.pinnedSpkiMax, `Najwyżej ${MOBILE_LIMITS.pinnedSpkiMax} skrótów`)
      .optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { error: 'Brak zmian do zapisania' })
  .refine(
    (v) => v.maxDays === undefined || v.idleDays === undefined || v.maxDays === 0 || v.maxDays >= v.idleDays,
    {
      error: 'Limit sesji nie może być krótszy niż czas bezczynności',
      path: ['maxDays'],
    },
  );
export type UpdateMobileSettingsInput = z.infer<typeof updateMobileSettingsSchema>;

const APPLE_ID = /^[A-Z0-9]{10}$/;
export const pushCredentialsSchema = z.object({
  /** Zawartość pliku AuthKey_XXXXXXXXXX.p8 (PEM, klucz ES256). */
  keyP8: z
    .string({ error: 'Wklej zawartość pliku .p8' })
    .trim()
    .max(4000, 'To nie wygląda na plik .p8')
    .regex(/^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$/, 'To nie wygląda na plik .p8'),
  keyId: z.string().trim().toUpperCase().regex(APPLE_ID, 'Key ID ma 10 znaków (litery i cyfry)'),
  teamId: z.string().trim().toUpperCase().regex(APPLE_ID, 'Team ID ma 10 znaków (litery i cyfry)'),
  bundleId: z
    .string()
    .trim()
    .max(155)
    .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, 'Bundle ID ma postać np. pl.firma.agentsproject'),
});
export type PushCredentialsInput = z.infer<typeof pushCredentialsSchema>;

/** Prefiks klucza klienta przekaźnika push (agents-project-push-api). */
export const PUSH_RELAY_KEY_PREFIX = 'ap_rly_';
export const pushRelaySchema = z.object({
  url: z
    .string({ error: 'Podaj adres przekaźnika' })
    .trim()
    .max(500)
    .url('Podaj pełny adres, np. https://push.example.com')
    .refine(
      (u) => /^https?:\/\//.test(u),
      'Adres musi zaczynać się od https:// (albo http:// w sieci wewnętrznej)',
    )
    .transform((u) => u.replace(/\/+$/, '')),
  key: z
    .string({ error: 'Podaj klucz przekaźnika' })
    .trim()
    .max(200)
    .regex(/^ap_rly_[A-Za-z0-9_-]{20,}$/, 'Klucz przekaźnika zaczyna się od ap_rly_'),
});
export type PushRelayInput = z.infer<typeof pushRelaySchema>;

export const pushModeSchema = z.object({
  mode: z.enum(PUSH_MODES, { error: 'Nieznany tryb wysyłki powiadomień' }),
});
export type PushModeInput = z.infer<typeof pushModeSchema>;

// ---------------------------------------------------------------------------------------------------------
// Odpowiedzi

/** GET /mobile/server: publiczna wizytówka, bez danych wrażliwych. */
export interface MobileServerInfoDto {
  service: typeof MOBILE_SERVICE_ID;
  instanceId: string;
  name: string;
  version: string;
  api: { current: (typeof MOBILE_API_VERSIONS)[number]; supported: string[] };
  mobile: { enabled: boolean; minAppVersion: string };
  /** Czas serwera (ISO): aplikacja ostrzega o rozjechanym zegarze przed TOTP. */
  time: string;
}

/** Zasady instancji widoczne dla aplikacji. */
export interface MobilePolicyDto {
  idleDays: number;
  maxDays: number;
  requireBiometric: boolean;
  requireAttest: boolean;
  pushContentMode: PushContentMode;
  pinnedSpki: string[];
}

/** POST /mobile/handshake. */
export interface MobileHandshakeDto {
  instanceId: string;
  name: string;
  appKey: { name: string; prefix: string; expiresAt: string | null };
  policy: MobilePolicyDto;
  push: { available: boolean };
  /** Serwer sprawdza App Attest (administrator podał identyfikator aplikacji). */
  attest: { available: boolean };
  time: string;
}

/** POST /mobile/attest/challenge. */
export interface MobileAttestChallengeDto {
  challenge: string;
  expiresIn: number;
}

export interface MobileTokensDto {
  status: 'ok';
  accessToken: string;
  accessExpiresIn: number;
  refreshToken: string;
  refreshExpiresAt: string;
  /** Bezwzględny koniec sesji; null = bez limitu. */
  sessionExpiresAt: string | null;
  device: { id: string; name: string };
}
export interface MobileTotpRequiredDto {
  status: 'totp_required';
  mfaTicket: string;
  expiresIn: number;
}
/** Konto wymaga konfiguracji (hasło tymczasowe albo brak TOTP): tokeny działają tylko na endpointach konfiguracji. */
export interface MobileSetupRequiredDto extends Omit<MobileTokensDto, 'status'> {
  status: 'setup_required';
  setup: 'password' | 'totp';
}
export type MobileLoginResultDto = MobileTokensDto | MobileTotpRequiredDto | MobileSetupRequiredDto;

export interface MobileStepUpDto {
  /** Do kiedy operacje wrażliwe nie wymagają ponownego kodu. */
  validUntil: string;
}

export interface MobileDevicePushDto {
  enabled: boolean;
  environment: ApnsEnvironment | null;
  pushTypes: NotificationType[];
  quietHours: QuietHours | null;
}
export interface MobileDeviceDto {
  id: string;
  name: string;
  model: string;
  osVersion: string;
  appVersion: string;
  current: boolean;
  push: MobileDevicePushDto;
  /** Urządzenie przeszło App Attest przy logowaniu (development = build z Xcode). */
  attest: 'production' | 'development' | null;
  lastSeenAt: string;
  createdAt: string;
}

export interface MobileBootstrapDto {
  me: MeDto;
  device: MobileDeviceDto;
  unreadNotifications: number;
  pendingProposals: number;
  /** Ostatni numer zdarzenia: od niego aplikacja otwiera /stream. */
  lastEventSeq: number;
  policy: MobilePolicyDto;
  server: { version: string; minAppVersion: string };
}

/** GET /mobile/push/:pushId: treść dla Notification Service Extension. */
export interface MobilePushContentDto {
  pushId: string;
  notificationId: string;
  type: NotificationType;
  title: string;
  body: string;
  objectType: string;
  objectKey: string | null;
  /** Ścieżka w aplikacji, np. /tasks/WEB-142. */
  path: string;
  createdAt: string;
}

export type AppKeyStatus = 'active' | 'grace' | 'expired' | 'revoked';
export interface AppKeyDto {
  id: string;
  name: string;
  prefix: string;
  status: AppKeyStatus;
  expiresAt: string | null;
  /** Do kiedy działa po rotacji. */
  graceUntil: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  devices: number;
  rotatedFromId: string | null;
  createdBy: string | null;
  createdAt: string;
}
/** Sekret i kod QR pokazywane administratorowi jeden raz. */
export interface CreatedAppKeyDto {
  key: AppKeyDto;
  secret: string;
  connectUri: string;
}

export interface MobileSettingsDto extends MobilePolicyDto {
  instanceId: string;
  name: string;
  enabled: boolean;
  minAppVersion: string;
  appId: string | null;
  push: PushCredentialsStatusDto;
  updatedAt: string | null;
}
/** Dane APNs bez klucza: jeden klucz .p8 obsługuje oba środowiska, środowisko podaje urządzenie. */
export interface PushCredentialsStatusDto {
  configured: boolean;
  keyId: string | null;
  teamId: string | null;
  bundleId: string | null;
  updatedAt: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  /** Ostatni błąd APNs (testu albo wysyłki), np. BadDeviceToken, InvalidProviderToken. */
  lastError: string | null;
  /** Aktywna droga wysyłki (ADR-031). `configured` dotyczy klucza .p8, `active`: wysyłka jest możliwa. */
  mode: PushMode;
  active: boolean;
  relay: PushRelayStatusDto;
}

/** Przekaźnik push bez klucza. */
export interface PushRelayStatusDto {
  configured: boolean;
  url: string | null;
  /** Nazwa klienta według przekaźnika. */
  client: string | null;
  updatedAt: string | null;
}

/** Wynik testowego powiadomienia. */
export interface PushTestResultDto {
  status: PushCredentialsStatusDto;
  /** Urządzenia administratora z włączonym push, do których wysłano test. */
  devices: { id: string; name: string; ok: boolean; error: string | null }[];
}

export interface AdminMobileDeviceDto extends Omit<MobileDeviceDto, 'current'> {
  user: { id: string; name: string; email: string };
  appKey: { id: string; name: string; prefix: string };
  revokedAt: string | null;
  lastIp: string | null;
}
