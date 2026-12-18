import {
  APNS_ENVIRONMENTS,
  createAppKeySchema,
  devicePreferencesSchema,
  MOBILE_API_VERSIONS,
  MOBILE_LIMITS,
  MOBILE_SERVICE_ID,
  mobileLoginSchema,
  mobileLoginTotpSchema,
  mobileRefreshSchema,
  mobileStepUpSchema,
  NOTIFICATION_TYPES,
  notificationActionSchema,
  PUSH_CONTENT_MODES,
  PUSH_MODES,
  pushCredentialsSchema,
  pushModeSchema,
  pushRelaySchema,
  pushTokenSchema,
  revokeAppKeySchema,
  rotateAppKeySchema,
  updateMobileSettingsSchema,
} from '@ap/shared';
import {
  arr,
  body,
  dateTime,
  idem,
  input,
  type Json,
  nullable,
  obj,
  ok,
  op,
  problem,
  ref,
  str,
} from './openapi';

/*
 * OpenAPI 3.1 dla aplikacji mobilnej (ADR-022): tylko endpointy modułu mobile. Pozostałe operacje aplikacja
 * wywołuje na tym samym REST /api/v1 co przeglądarka, z tokenem sesji mobilnej zamiast ciasteczka.
 * Dokument jest kontraktem dla klienta Swift (swift-openapi-generator).
 */

const uuid = str(undefined, { format: 'uuid' });
const pathId = (name: string, schema: Json = { type: 'string', format: 'uuid' }) => ({
  name,
  in: 'path',
  required: true,
  schema,
});

const errors = {
  '400': problem('Błąd walidacji (errors: lista pól)'),
  '401': problem(
    'Po typie aplikacja wie, co zrobić: `/problems/app-key-invalid` (poproś o nowy klucz), `/problems/session-expired` (odśwież albo zaloguj ponownie), `/problems/dpop-invalid` (zły dowód DPoP), `/problems/step-up-required` (potwierdź kodem TOTP)',
  ),
  '403': problem(
    'Brak uprawnienia, `/problems/mobile-disabled` (aplikacja mobilna wyłączona), `/problems/attestation-required` albo `/problems/attestation-invalid` (App Attest)',
  ),
  '404': problem('Nie istnieje albo brak dostępu'),
  '426': problem('Wersja aplikacji poniżej minimalnej (`/problems/app-outdated`)'),
  '429': problem('Przekroczony limit żądań'),
};
const noContent = { '204': { description: 'Gotowe' } };

/** Wymagania bezpieczeństwa w notacji OpenAPI (wszystkie elementy jednego obiektu naraz). */
const SEC = {
  public: [],
  key: [{ appKey: [] }],
  keyDpop: [{ appKey: [], dpop: [] }],
  session: [{ appKey: [], session: [] }],
  sessionDpop: [{ appKey: [], session: [], dpop: [] }],
} as const;

const tagAccess = (s: string) => `\n\nDostęp: ${s}.`;

const deviceProps = {
  id: uuid,
  name: str(),
  model: str(undefined, { examples: ['iPhone17,1'] }),
  osVersion: str(),
  appVersion: str(),
  push: ref('MobileDevicePush'),
  attest: nullable(
    str('Wynik App Attest przy logowaniu; development = kompilacja z Xcode', {
      enum: ['production', 'development'],
    }),
  ),
  lastSeenAt: dateTime,
  createdAt: dateTime,
};

const schemas: Record<string, Json> = {
  Problem: obj(
    {
      type: str('Np. `/problems/step-up-required`, `/problems/app-outdated`'),
      title: str(),
      status: { type: 'integer' },
      detail: str('Komunikat dla człowieka (po polsku)'),
      errors: arr(obj({ path: str(), message: str() })),
    },
    ['type', 'title', 'status'],
  ),
  MobileServerInfo: obj({
    service: str('Zawsze ta wartość: tak aplikacja rozpoznaje serwer', { const: MOBILE_SERVICE_ID }),
    instanceId: uuid,
    name: str('Nazwa instancji', { examples: ['Agents Project · Firma'] }),
    version: str('Wersja serwera', { examples: ['1.3.0'] }),
    api: obj({
      current: str(undefined, { enum: [...MOBILE_API_VERSIONS] }),
      supported: arr(str()),
    }),
    mobile: obj({ enabled: { type: 'boolean' }, minAppVersion: str(undefined, { examples: ['1.0.0'] }) }),
    time: { ...dateTime, description: 'Czas serwera: kontrola zegara przed TOTP i DPoP' },
  }),
  MobilePolicy: obj({
    idleDays: { type: 'integer', description: 'Wylogowanie po tylu dniach bez otwarcia aplikacji' },
    maxDays: { type: 'integer', description: 'Bezwzględny limit sesji w dniach; 0 = bez limitu' },
    requireBiometric: { type: 'boolean', description: 'Face ID / kod telefonu przy otwarciu' },
    requireAttest: { type: 'boolean', description: 'Rejestracja urządzenia wymaga App Attest' },
    pushContentMode: str(undefined, { enum: [...PUSH_CONTENT_MODES] }),
    pinnedSpki: arr(str('SHA-256 klucza publicznego certyfikatu (base64)')),
  }),
  MobileHandshake: obj({
    instanceId: uuid,
    name: str(),
    appKey: obj({ name: str(), prefix: str(), expiresAt: nullable(dateTime) }),
    policy: ref('MobilePolicy'),
    push: obj({ available: { type: 'boolean', description: 'Administrator skonfigurował APNs' } }),
    attest: obj({
      available: {
        type: 'boolean',
        description:
          'Serwer sprawdza App Attest; gdy `policy.requireAttest`, logowanie bez niego się nie uda',
      },
    }),
    time: dateTime,
  }),
  MobileAttestChallenge: obj({
    challenge: str('Jednorazowe wyzwanie (base64url, 43 znaki)'),
    expiresIn: { type: 'integer', examples: [300] },
  }),
  MobileTokens: obj({
    status: str(undefined, { const: 'ok' }),
    accessToken: str('ap_mat_…, ważny `accessExpiresIn` sekund'),
    accessExpiresIn: { type: 'integer', examples: [MOBILE_LIMITS.accessTtlSec] },
    refreshToken: str('ap_mrt_…, jednorazowy: każde odświeżenie zwraca nowy'),
    refreshExpiresAt: dateTime,
    sessionExpiresAt: nullable(dateTime),
    device: obj({ id: uuid, name: str() }),
  }),
  MobileTotpRequired: obj({
    status: str(undefined, { const: 'totp_required' }),
    mfaTicket: str('ap_mfa_…, jednorazowy, związany z kluczem DPoP z pierwszego kroku'),
    expiresIn: { type: 'integer', examples: [MOBILE_LIMITS.mfaTicketTtlSec] },
  }),
  MobileSetupRequired: {
    allOf: [
      ref('MobileTokens'),
      obj({
        status: str(undefined, { const: 'setup_required' }),
        setup: str('Wymagany krok: własne hasło albo włączenie TOTP', { enum: ['password', 'totp'] }),
      }),
    ],
  },
  MobileLoginResult: {
    oneOf: [ref('MobileTokens'), ref('MobileTotpRequired'), ref('MobileSetupRequired')],
    discriminator: {
      propertyName: 'status',
      mapping: {
        ok: '#/components/schemas/MobileTokens',
        totp_required: '#/components/schemas/MobileTotpRequired',
        setup_required: '#/components/schemas/MobileSetupRequired',
      },
    },
  },
  MobileStepUp: obj({ validUntil: dateTime }),
  MobileDevicePush: obj({
    enabled: { type: 'boolean' },
    environment: nullable(str(undefined, { enum: [...APNS_ENVIRONMENTS] })),
    pushTypes: arr(str(undefined, { enum: [...NOTIFICATION_TYPES] })),
    quietHours: nullable(obj({ start: str(), end: str(), timeZone: str() })),
  }),
  MobileDevice: obj({
    ...deviceProps,
    current: { type: 'boolean', description: 'Urządzenie, z którego przyszło żądanie' },
  }),
  MobileBootstrap: obj({
    me: { type: 'object', description: 'Jak GET /auth/me (MeDto)' },
    device: ref('MobileDevice'),
    unreadNotifications: { type: 'integer' },
    pendingProposals: { type: 'integer' },
    lastEventSeq: { type: 'integer', description: 'Kursor dla /stream (Last-Event-ID) i /events?after=' },
    policy: ref('MobilePolicy'),
    server: obj({ version: str(), minAppVersion: str() }),
  }),
  MobilePushContent: obj({
    pushId: str(),
    notificationId: uuid,
    type: str(undefined, { enum: [...NOTIFICATION_TYPES] }),
    title: str(),
    body: str(),
    objectType: str(),
    objectKey: nullable(str(undefined, { examples: ['WEB-142'] })),
    path: str('Ścieżka w aplikacji', { examples: ['/tasks/WEB-142'] }),
    createdAt: dateTime,
  }),
  AppKey: obj({
    id: uuid,
    name: str(),
    prefix: str(undefined, { examples: ['ap_app_8Hk2'] }),
    status: str(undefined, { enum: ['active', 'grace', 'expired', 'revoked'] }),
    expiresAt: nullable(dateTime),
    graceUntil: nullable({ ...dateTime, description: 'Po rotacji: do kiedy stary klucz działa' }),
    revokedAt: nullable(dateTime),
    lastUsedAt: nullable(dateTime),
    devices: { type: 'integer' },
    rotatedFromId: nullable(uuid),
    createdBy: nullable(str()),
    createdAt: dateTime,
  }),
  CreatedAppKey: obj({
    key: ref('AppKey'),
    secret: str('Pełny klucz ap_app_…, pokazywany tylko raz'),
    connectUri: str('Treść kodu QR: agentsproject://connect?server=…&key=…'),
  }),
  PushCredentialsStatus: obj({
    configured: { type: 'boolean' },
    keyId: nullable(str()),
    teamId: nullable(str()),
    bundleId: nullable(str()),
    updatedAt: nullable(dateTime),
    lastTestAt: nullable(dateTime),
    lastTestOk: nullable({ type: 'boolean' }),
    lastError: nullable(str('Ostatni błąd APNs, np. InvalidProviderToken')),
    mode: str('Droga wysyłki: bezpośrednio do APNs albo przez przekaźnik push', { enum: [...PUSH_MODES] }),
    active: { type: 'boolean', description: 'Aktywny tryb ma dane dostępowe, wysyłka jest możliwa' },
    relay: obj({
      configured: { type: 'boolean' },
      url: nullable(str()),
      client: nullable(str('Nazwa klienta według przekaźnika')),
      updatedAt: nullable(dateTime),
    }),
  }),
  PushTestResult: obj({
    status: ref('PushCredentialsStatus'),
    devices: arr(
      obj({
        id: str(undefined, { format: 'uuid' }),
        name: str(),
        ok: { type: 'boolean' },
        error: nullable(str()),
      }),
    ),
  }),
  MobileSettings: {
    allOf: [
      ref('MobilePolicy'),
      obj({
        instanceId: uuid,
        name: str(),
        enabled: { type: 'boolean' },
        minAppVersion: str(),
        appId: nullable(
          str('Team ID.Bundle ID dla App Attest', { examples: ['ABCDE12345.pl.firma.agents'] }),
        ),
        push: ref('PushCredentialsStatus'),
        updatedAt: nullable(dateTime),
      }),
    ],
  },
  /** Lista administratora: bez pola `current` (urządzenia innych osób). */
  AdminMobileDevice: obj({
    ...deviceProps,
    user: obj({ id: uuid, name: str(), email: str() }),
    appKey: obj({ id: uuid, name: str(), prefix: str() }),
    revokedAt: nullable(dateTime),
    lastIp: nullable(str()),
  }),
  MobileLogin: input(mobileLoginSchema),
  MobileLoginTotp: input(mobileLoginTotpSchema),
  MobileRefresh: input(mobileRefreshSchema),
  MobileStepUpInput: input(mobileStepUpSchema),
  PushToken: input(pushTokenSchema),
  DevicePreferences: input(devicePreferencesSchema),
  NotificationAction: input(notificationActionSchema),
  CreateAppKey: input(createAppKeySchema),
  RotateAppKey: input(rotateAppKeySchema),
  RevokeAppKey: input(revokeAppKeySchema),
  UpdateMobileSettings: input(updateMobileSettingsSchema),
  PushCredentials: input(pushCredentialsSchema),
  PushRelay: input(pushRelaySchema),
  PushMode: input(pushModeSchema),
};

export function buildMobileOpenApi(serverUrl = '/api/v1') {
  const conn = 'Połączenie';
  const auth = 'Logowanie i sesja';
  const dev = 'Urządzenie i powiadomienia';
  const adm = 'Administracja → Aplikacja';
  const admin = (summary: string, extra: Json, sensitive = false) =>
    op(summary, {
      tags: [adm],
      security: sensitive ? SEC.sessionDpop : SEC.session,
      ...extra,
      description: `${(extra.description as string | undefined) ?? ''}${tagAccess(
        sensitive ? 'administrator, DPoP i step-up (kod TOTP z ostatnich 10 minut)' : 'administrator',
      )}`.trim(),
    });

  return {
    openapi: '3.1.0',
    info: {
      title: 'Agents Project · API aplikacji mobilnej',
      version: '1.0.0',
      description: [
        'Endpointy modułu `mobile` (ADR-022). Pozostałe operacje (zadania, projekty, notatki, powiadomienia,',
        'administracja…) aplikacja wywołuje na tym samym REST `/api/v1` co przeglądarka, z tymi samymi',
        'uprawnieniami osoby. Opis tych endpointów: `/api/v1/docs`.',
        '',
        '**Połączenie:** `GET /mobile/server` (wizytówka, wersje), potem `POST /mobile/handshake` z kluczem',
        'aplikacji od administratora. **Logowanie:** `POST /mobile/auth/login`, przy TOTP drugi krok',
        '`POST /mobile/auth/login/totp`. **Sesja:** access token na 15 minut, odświeżany przez',
        '`POST /mobile/auth/refresh` (rotacja; ponowne użycie starego tokenu kończy sesję urządzenia).',
        '',
        'Nagłówki każdego żądania:',
        '- `X-App-Key: ap_app_…` klucz aplikacji (także `/stream`),',
        '- `Authorization: Bearer ap_mat_…` po zalogowaniu,',
        '- `DPoP: <JWT>` dowód posiadania klucza urządzenia (RFC 9449, ES256, `htm`, `htu`, `iat`, `jti`, `ath`)',
        '  przy refresh, step-up, `/stream` i operacjach wrażliwych,',
        '- `X-App-Version: 1.0.0 (42)`: poniżej minimalnej wersji **426** `/problems/app-outdated`,',
        '- `Idempotency-Key` przy ponawianych zapisach.',
        '',
        'Operacje wrażliwe bez świeżego kodu TOTP zwracają **401** `/problems/step-up-required`:',
        'wywołaj `POST /mobile/auth/step-up` i powtórz żądanie.',
        '- Błędy: `application/problem+json` (RFC 9457), komunikaty po polsku.',
      ].join('\n'),
    },
    servers: [{ url: serverUrl }],
    tags: [{ name: conn }, { name: auth }, { name: dev }, { name: adm }],
    components: {
      securitySchemes: {
        appKey: {
          type: 'apiKey',
          in: 'header',
          name: 'X-App-Key',
          description: 'Klucz aplikacji ap_app_… z panelu Administracja → Aplikacja',
        },
        session: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'ap_mat_…',
          description: 'Access token sesji mobilnej',
        },
        dpop: {
          type: 'apiKey',
          in: 'header',
          name: 'DPoP',
          description: 'Dowód posiadania klucza urządzenia (RFC 9449)',
        },
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description: 'Ponowione żądanie z tym samym kluczem i treścią zwraca zapamiętaną odpowiedź (24 h).',
          schema: { type: 'string', maxLength: 255 },
        },
      },
      schemas,
    },
    paths: {
      '/mobile/server': {
        get: op('Wizytówka serwera', {
          tags: [conn],
          security: SEC.public,
          description: `Pierwsze wywołanie po wpisaniu adresu. Bez danych wrażliwych; działa także przy wyłączonej aplikacji mobilnej (wtedy \`mobile.enabled: false\`).${tagAccess('publiczny, limit per IP')}`,
          responses: { ...ok(ref('MobileServerInfo')), '429': errors['429'] },
        }),
      },
      '/mobile/handshake': {
        post: op('Sprawdź klucz aplikacji i pobierz zasady', {
          tags: [conn],
          security: SEC.key,
          description: `Wynik zależy tylko od klucza: zasady instancji, dostępność push, nazwa i ważność klucza.${tagAccess('klucz aplikacji')}`,
          responses: { ...ok(ref('MobileHandshake')), ...errors },
        }),
      },
      '/mobile/attest/challenge': {
        post: op('Wyzwanie do App Attest', {
          tags: [auth],
          security: SEC.key,
          description: `Jednorazowe, ważne 5 minut. Aplikacja wywołuje \`DCAppAttestService.attestKey\` z \`clientDataHash\` = SHA-256 z tekstu \`\${challenge}.\${jkt}\` (jkt: odcisk RFC 7638 klucza DPoP) i wysyła wynik w \`attestation\` przy logowaniu. **404** \`/problems/attestation-unavailable\`, gdy administrator nie podał identyfikatora aplikacji.${tagAccess('klucz aplikacji')}`,
          responses: { ...ok(ref('MobileAttestChallenge')), ...errors },
        }),
      },
      '/mobile/auth/login': {
        post: op('Zaloguj: e-mail i hasło', {
          tags: [auth],
          security: SEC.keyDpop,
          description: `Rejestruje klucz publiczny DPoP urządzenia; dowód DPoP musi być podpisany tym kluczem. Konto z TOTP (wymagane dla wszystkich): \`totp_required\` z biletem. Hasło tymczasowe albo brak TOTP: \`setup_required\` z tokenami działającymi tylko na \`/auth/setup/password\` i \`/auth/totp/*\`. Te same limity prób i blokada konta co w przeglądarce. App Attest sprawdzany przed hasłem: brak przy \`requireAttest\` to **403** \`/problems/attestation-required\`, nieprawidłowe poświadczenie **403** \`/problems/attestation-invalid\`.${tagAccess('klucz aplikacji i DPoP')}`,
          requestBody: body('MobileLogin'),
          responses: { ...ok(ref('MobileLoginResult')), ...errors },
        }),
      },
      '/mobile/auth/login/totp': {
        post: op('Zaloguj: kod TOTP albo kod zapasowy', {
          tags: [auth],
          security: SEC.keyDpop,
          description: `Dowód DPoP musi być podpisany kluczem z pierwszego kroku. Hasło tymczasowe: \`setup_required\` (\`password\`).${tagAccess('klucz aplikacji i DPoP')}`,
          requestBody: body('MobileLoginTotp'),
          responses: { ...ok(ref('MobileLoginResult')), ...errors },
        }),
      },
      '/mobile/auth/refresh': {
        post: op('Odśwież tokeny', {
          tags: [auth],
          security: SEC.keyDpop,
          description: `Zwraca nową parę; poprzedni refresh token przestaje działać. Jego ponowne użycie po ponad 30 sekundach kończy sesję urządzenia i zapisuje zdarzenie \`mobile.session.reuse_detected\` (wcześniej: odmowa bez wylogowania, typowe ponowienie po zerwanym połączeniu). Tokeny działają tylko z kluczem DPoP urządzenia.${tagAccess('klucz aplikacji i DPoP')}`,
          requestBody: body('MobileRefresh'),
          responses: { ...ok(ref('MobileTokens')), ...errors },
        }),
      },
      '/mobile/auth/step-up': {
        post: op('Potwierdź kodem TOTP przed operacją wrażliwą', {
          tags: [auth],
          security: SEC.sessionDpop,
          description: `Przez 10 minut operacje wrażliwe (hasło, TOTP, klucze, zasady, cudze urządzenia) nie wymagają ponownego kodu.${tagAccess('sesja i DPoP')}`,
          requestBody: body('MobileStepUpInput'),
          responses: { ...ok(ref('MobileStepUp')), ...errors },
        }),
      },
      '/mobile/auth/logout': {
        post: op('Wyloguj to urządzenie', {
          tags: [auth],
          security: SEC.session,
          description: `Kończy sesję i usuwa token push urządzenia.${tagAccess('sesja')}`,
          responses: { ...noContent, ...errors },
        }),
      },
      '/mobile/bootstrap': {
        get: op('Stan startowy aplikacji', {
          tags: [dev],
          security: SEC.session,
          description: `Jedno wywołanie po uruchomieniu: profil, urządzenie, liczniki, kursor zdarzeń, zasady.${tagAccess('sesja')}`,
          responses: { ...ok(ref('MobileBootstrap')), ...errors },
        }),
      },
      '/mobile/devices': {
        get: op('Moje urządzenia', {
          tags: [dev],
          security: SEC.session,
          description: tagAccess('sesja').trim(),
          responses: { ...ok(arr(ref('MobileDevice'))), ...errors },
        }),
      },
      '/mobile/devices/current/push': {
        put: op('Zarejestruj token powiadomień', {
          tags: [dev],
          security: SEC.session,
          description: `Token APNs tego urządzenia; ten sam token przypisany wcześniej innemu urządzeniu jest mu odbierany.${tagAccess('sesja')}`,
          requestBody: body('PushToken'),
          responses: { ...ok(ref('MobileDevice')), ...errors },
        }),
        delete: op('Wyłącz powiadomienia na tym urządzeniu', {
          tags: [dev],
          security: SEC.session,
          description: tagAccess('sesja').trim(),
          responses: { ...noContent, ...errors },
        }),
      },
      '/mobile/devices/current/preferences': {
        patch: op('Preferencje urządzenia', {
          tags: [dev],
          security: SEC.session,
          description: `Nazwa, typy powiadomień push i godziny ciszy.${tagAccess('sesja')}`,
          requestBody: body('DevicePreferences'),
          responses: { ...ok(ref('MobileDevice')), ...errors },
        }),
      },
      '/mobile/devices/{id}': {
        parameters: [pathId('id')],
        delete: op('Wyloguj urządzenie', {
          tags: [dev],
          security: SEC.sessionDpop,
          description: `Inne niż bieżące wymaga step-up. Także z przeglądarki (sesja ciasteczkowa), bez DPoP.${tagAccess('sesja i DPoP')}`,
          responses: { ...noContent, ...errors },
        }),
      },
      '/mobile/push/{pushId}': {
        parameters: [pathId('pushId', { type: 'string', pattern: '^ap_psh_' })],
        get: op('Treść powiadomienia dla rozszerzenia', {
          tags: [dev],
          security: SEC.session,
          description: `Dla Notification Service Extension w trybie prywatnym. Ważne ${MOBILE_LIMITS.pushContentTtlHours} h, tylko dla odbiorcy; dostęp do obiektu sprawdzany przy odczycie (odebrany dostęp: 404).${tagAccess('sesja')}`,
          responses: { ...ok(ref('MobilePushContent')), ...errors },
        }),
      },
      '/mobile/notifications/{id}/actions': {
        parameters: [pathId('id')],
        post: op('Akcja z powiadomienia', {
          tags: [dev],
          security: SEC.session,
          description: `Oznacz jako przeczytane, odpowiedz komentarzem, zaakceptuj albo odrzuć propozycję agenta. Zapisuje zdarzenie jak ta sama operacja w przeglądarce.${tagAccess('sesja')}`,
          parameters: [idem],
          requestBody: body('NotificationAction'),
          responses: { ...noContent, ...errors },
        }),
      },
      '/mobile/admin/keys': {
        get: admin('Klucze aplikacji', { responses: { ...ok(arr(ref('AppKey'))), ...errors } }),
        post: admin(
          'Utwórz klucz aplikacji',
          {
            description: 'Sekret i treść kodu QR są w odpowiedzi tylko ten jeden raz.',
            requestBody: body('CreateAppKey'),
            responses: { ...ok(ref('CreatedAppKey'), 'Utworzono', '201'), ...errors },
          },
          true,
        ),
      },
      '/mobile/admin/keys/{id}/rotate': {
        parameters: [pathId('id')],
        post: admin(
          'Rotuj klucz aplikacji',
          {
            description: 'Nowy klucz; stary działa do końca okresu przejściowego (domyślnie 7 dni).',
            requestBody: body('RotateAppKey'),
            responses: { ...ok(ref('CreatedAppKey'), 'Utworzono', '201'), ...errors },
          },
          true,
        ),
      },
      '/mobile/admin/keys/{id}/revoke': {
        parameters: [pathId('id')],
        post: admin(
          'Odwołaj klucz aplikacji',
          {
            description: 'Natychmiast; opcjonalnie wylogowuje urządzenia zarejestrowane tym kluczem.',
            requestBody: body('RevokeAppKey'),
            responses: { ...ok(ref('AppKey')), ...errors },
          },
          true,
        ),
      },
      '/mobile/admin/settings': {
        get: admin('Zasady aplikacji mobilnej', { responses: { ...ok(ref('MobileSettings')), ...errors } }),
        patch: admin(
          'Zmień zasady',
          {
            description: 'Wyłączenie aplikacji odcina wszystkie urządzenia od razu.',
            requestBody: body('UpdateMobileSettings'),
            responses: { ...ok(ref('MobileSettings')), ...errors },
          },
          true,
        ),
      },
      '/mobile/admin/push-credentials': {
        put: admin(
          'Zapisz dane APNs',
          {
            description:
              'Klucz .p8 jest szyfrowany w bazie i nigdy nie wraca w odpowiedzi. Przed zapisem serwer podpisuje próbny token ES256.',
            requestBody: body('PushCredentials'),
            responses: { ...ok(ref('PushCredentialsStatus')), ...errors },
          },
          true,
        ),
        delete: admin(
          'Usuń dane APNs',
          { responses: { ...ok(ref('PushCredentialsStatus')), ...errors } },
          true,
        ),
      },
      '/mobile/admin/push-relay': {
        put: admin(
          'Zapisz przekaźnik push',
          {
            description:
              'Klucz ap_rly_ jest sprawdzany w przekaźniku (GET /v1/whoami) przed zapisem, szyfrowany w bazie i nigdy nie wraca. Nie zmienia trybu wysyłki.',
            requestBody: body('PushRelay'),
            responses: { ...ok(ref('PushCredentialsStatus')), ...errors },
          },
          true,
        ),
        delete: admin(
          'Usuń przekaźnik push',
          { responses: { ...ok(ref('PushCredentialsStatus')), ...errors } },
          true,
        ),
      },
      '/mobile/admin/push-mode': {
        put: admin(
          'Zmień drogę wysyłki push',
          {
            description:
              'Tylko na tryb z zapisanymi danymi; dane drugiego trybu zostają (powrót jednym kliknięciem).',
            requestBody: body('PushMode'),
            responses: { ...ok(ref('PushCredentialsStatus')), ...errors },
          },
          true,
        ),
      },
      '/mobile/admin/push-credentials/test': {
        post: admin('Wyślij testowe powiadomienie', {
          description: 'Na urządzenia administratora z włączonym push; wynik per urządzenie od razu.',
          responses: { ...ok(ref('PushTestResult')), ...errors },
        }),
      },
      '/mobile/admin/devices': {
        get: admin('Wszystkie urządzenia', {
          parameters: [
            { name: 'userId', in: 'query', required: false, schema: { type: 'string', format: 'uuid' } },
            { name: 'appKeyId', in: 'query', required: false, schema: { type: 'string', format: 'uuid' } },
            {
              name: 'status',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['active', 'revoked', 'all'] },
            },
          ],
          responses: { ...ok(arr(ref('AdminMobileDevice'))), ...errors },
        }),
      },
      '/mobile/admin/devices/{id}/revoke': {
        parameters: [pathId('id')],
        post: admin('Wyloguj urządzenie zdalnie', { responses: { ...noContent, ...errors } }, true),
      },
    },
  };
}
