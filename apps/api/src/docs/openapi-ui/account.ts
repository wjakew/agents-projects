import {
  acceptInvitationSchema,
  changePasswordSchema,
  createInvitationSchema,
  createUserSchema,
  deleteAccountSchema,
  NOTIFICATION_TYPES,
  ROLES,
  requestPasswordResetSchema,
  resetPasswordSchema,
  setupPasswordSchema,
  totpEnableSchema,
  USER_STATUSES,
  updatePreferencesSchema,
  updateUserSchema,
} from '@ap/shared';
import { arr, body, dateTime, input, type Json, nullable, obj, ok, op, problem, ref, str } from '../openapi';
import type { UiPart } from '../openapi-app';

/** Kontrakt aplikacji (ADR-025). Konto i ludzie: /auth/*, /users, /invitations. */

const uuid = str(undefined, { format: 'uuid' });
const role = str(undefined, { enum: [...ROLES] });
const pathId = (name: string, schema: Json = { type: 'string', format: 'uuid' }) => ({
  name,
  in: 'path',
  required: true,
  schema,
});
const noContent = { '204': { description: 'Gotowe' } };
/** Publiczne: tylko klucz aplikacji, bez sesji. */
const PUBLIC = [{ appKey: [] }];

const account = 'Konto';
const people = 'Użytkownicy';
const invites = 'Zaproszenia';

const e = {
  '400': problem('Błąd walidacji (errors: lista pól)'),
  '401': problem(
    'Brak lub wygasła sesja; przy operacjach wrażliwych i zmianach administracyjnych `/problems/step-up-required` (potwierdź kodem TOTP)',
  ),
  '403': problem('Brak uprawnienia albo konto wymaga najpierw konfiguracji (hasło, TOTP)'),
  '404': problem('Nie istnieje'),
  '409': problem('Konflikt ze stanem danych'),
  '429': problem('Przekroczony limit żądań'),
};
const pick = (...codes: (keyof typeof e)[]) => Object.fromEntries(codes.map((c) => [c, e[c]]));

const userProps = {
  id: uuid,
  email: str(),
  name: str(),
  role,
  avatarColor: str(),
  totpEnabled: { type: 'boolean' },
  demo: {
    type: 'boolean',
    description:
      'Konto pokazowe (ADR-026): logowanie bez TOTP na serwerze z DEMO_ACCOUNTS=true; bez zmiany hasła i TOTP',
  },
};

/**
 * Pola dodane po wydaniu aplikacji iOS: opcjonalne w kontrakcie, żeby nowa aplikacja działała też ze starszym
 * serwerem (wygenerowany klient odrzuca odpowiedź bez pola wymaganego).
 */
const later = (o: { required: string[] } & Record<string, unknown>, ...keys: string[]) => ({
  ...o,
  required: o.required.filter((k) => !keys.includes(k)),
});

const schemas: Record<string, Json> = {
  EmailPreference: obj({
    type: str(undefined, { enum: [...NOTIFICATION_TYPES] }),
    enabled: { type: 'boolean' },
    locked: { type: 'boolean', description: 'Obowiązkowe w zasadach organizacji: nie da się wyłączyć' },
  }),
  AuthMe: later(
    obj({
      ...userProps,
      notifyEmail: { type: 'boolean' },
      emailTypes: arr(ref('EmailPreference')),
      setup: nullable(
        str('Kolejny wymagany krok konfiguracji konta; null, gdy konto jest gotowe', {
          enum: ['password', 'totp'],
        }),
      ),
      recoveryCodesLeft: { type: 'integer', description: 'Niewykorzystane kody zapasowe' },
    }),
    'demo',
  ),
  UpdateMyPreferences: input(updatePreferencesSchema),
  ChangePassword: input(changePasswordSchema),
  DeleteAccount: input(deleteAccountSchema),
  SetupPassword: input(setupPasswordSchema),
  TotpSetup: obj({
    secret: str('Sekret base32 do wpisania ręcznie'),
    uri: str('otpauth://totp/… do zeskanowania jako kod QR'),
  }),
  TotpCode: input(totpEnableSchema),
  RecoveryCodes: obj({ codes: arr(str()) }),
  RequestPasswordReset: input(requestPasswordResetSchema),
  ResetPassword: input(resetPasswordSchema),
  UserAccount: later(
    obj({
      ...userProps,
      status: str(undefined, { enum: [...USER_STATUSES] }),
      lastLoginAt: nullable(dateTime),
      createdAt: dateTime,
      mustChangePassword: {
        type: 'boolean',
        description: 'Hasło tymczasowe od administratora, jeszcze niezmienione',
      },
    }),
    'demo',
  ),
  UsersSettings: obj({
    demoAccounts: {
      type: 'boolean',
      description: 'Konta pokazowe bez TOTP są dozwolone (DEMO_ACCOUNTS=true, ADR-026)',
    },
  }),
  CreateUser: input(createUserSchema),
  CreatedUser: obj({
    user: ref('UserAccount'),
    password: str('Hasło tymczasowe, pokazane administratorowi jeden raz'),
  }),
  UpdateUser: input(updateUserSchema),
  Invitation: obj({
    id: uuid,
    email: str(),
    role,
    status: str(undefined, { enum: ['pending', 'expired'] }),
    invitedBy: nullable(str('Nazwa zapraszającego')),
    expiresAt: dateTime,
    createdAt: dateTime,
  }),
  CreateInvitation: input(createInvitationSchema),
  InvitationPreview: obj({ email: str(), role, expiresAt: dateTime }),
  AcceptInvitation: input(acceptInvitationSchema),
  AcceptInvitationResult: obj({ ok: { type: 'boolean', const: true } }),
};

const paths: Record<string, Json> = {
  '/auth/me': {
    get: op('Bieżący użytkownik', {
      operationId: 'getAuthMe',
      tags: [account],
      description: 'Dostępne także przed dokończeniem konfiguracji konta (pole `setup`).',
      responses: { ...ok(ref('AuthMe')), ...pick('401') },
    }),
  },
  '/auth/me/preferences': {
    patch: op('Zmiana preferencji powiadomień e-mail', {
      operationId: 'updateMyPreferences',
      tags: [account],
      description:
        '`emailTypes: null` przywraca domyślne organizacji; obowiązkowych typów nie da się wyłączyć.',
      requestBody: body('UpdateMyPreferences'),
      responses: { ...ok(ref('AuthMe')), ...pick('400', '401', '403') },
    }),
  },
  '/auth/password': {
    post: op('Zmiana hasła', {
      operationId: 'changePassword',
      tags: [account],
      description: 'Wymaga step-up (świeżego potwierdzenia kodem TOTP).',
      requestBody: body('ChangePassword'),
      responses: { ...noContent, ...pick('400', '401', '403', '429') },
    }),
  },
  '/auth/setup/password': {
    post: op('Własne hasło w miejsce tymczasowego', {
      operationId: 'setupPassword',
      tags: [account],
      description: 'Pierwszy krok konfiguracji konta (`setup: password`).',
      requestBody: body('SetupPassword'),
      responses: { ...noContent, ...pick('400', '401', '429') },
    }),
  },
  '/auth/totp/setup': {
    post: op('Nowy sekret TOTP', {
      operationId: 'setupTotp',
      tags: [account],
      description: 'Sekret ważny 15 minut, do potwierdzenia pierwszym kodem (`enableTotp`).',
      responses: { ...ok(ref('TotpSetup')), ...pick('401', '409') },
    }),
  },
  '/auth/totp/enable': {
    post: op('Włączenie TOTP', {
      operationId: 'enableTotp',
      tags: [account],
      description: 'Potwierdzenie pierwszym kodem; zwraca kody zapasowe (pokazywane jeden raz).',
      requestBody: body('TotpCode'),
      responses: { ...ok(ref('RecoveryCodes')), ...pick('400', '401', '409', '429') },
    }),
  },
  '/auth/totp/recovery-codes': {
    post: op('Nowe kody zapasowe', {
      operationId: 'regenerateRecoveryCodes',
      tags: [account],
      description: 'Poprzednie kody przestają działać.',
      requestBody: body('TotpCode'),
      responses: { ...ok(ref('RecoveryCodes')), ...pick('400', '401', '403', '429') },
    }),
  },
  '/auth/password-reset': {
    post: op('Prośba o link do resetu hasła', {
      operationId: 'requestPasswordReset',
      tags: [account],
      description: 'Zawsze 204, żeby nie zdradzać, czy konto istnieje.',
      security: PUBLIC,
      requestBody: body('RequestPasswordReset'),
      responses: { ...noContent, ...pick('400', '429') },
    }),
  },
  '/auth/password-reset/{token}': {
    parameters: [pathId('token', { type: 'string' })],
    post: op('Nowe hasło z linku resetu', {
      operationId: 'resetPassword',
      tags: [account],
      security: PUBLIC,
      requestBody: body('ResetPassword'),
      responses: { ...noContent, ...pick('400', '404', '429') },
    }),
  },
  '/auth/logout-all': {
    post: op('Wylogowanie ze wszystkich urządzeń', {
      operationId: 'logoutAll',
      tags: [account],
      description: 'Kończy wszystkie sesje, także bieżącą.',
      responses: { ...noContent, ...pick('401') },
    }),
  },
  '/auth/account/delete': {
    post: op('Usunięcie własnego konta', {
      operationId: 'deleteMyAccount',
      tags: [account],
      description:
        'ADR-027. Potwierdzenie hasłem i, przy włączonym TOTP (poza kontem pokazowym), kodem `code` albo `recoveryCode`. Konto zostaje zanonimizowane: treści zostają podpisane „Usunięty użytkownik”, sesje, urządzenia i dane osobowe znikają. Nieodwracalne. Ostatni aktywny administrator dostaje 409. Z aplikacji wymaga DPoP.',
      requestBody: body('DeleteAccount'),
      responses: { ...noContent, ...pick('400', '401', '409', '429') },
    }),
  },
  '/users': {
    get: op('Lista użytkowników', {
      operationId: 'listUsers',
      tags: [people],
      description: 'Dostępna dla każdego zalogowanego (przypisywanie zadań).',
      responses: { ...ok(arr(ref('UserAccount'))), ...pick('401', '403') },
    }),
    post: op('Nowe konto bez zaproszenia', {
      operationId: 'createUser',
      tags: [people],
      description: 'Administrator. Odpowiedź zawiera hasło tymczasowe (jedyny raz). Wymaga step-up.',
      requestBody: body('CreateUser'),
      responses: { ...ok(ref('CreatedUser'), 'Utworzono', '201'), ...pick('400', '401', '403', '409') },
    }),
  },
  '/users/settings': {
    get: op('Ustawienia panelu Użytkownicy', {
      operationId: 'getUsersSettings',
      tags: [people],
      description: 'Administrator. Czy serwer pozwala na konta pokazowe (ADR-026).',
      responses: { ...ok(ref('UsersSettings')), ...pick('401', '403') },
    }),
  },
  '/users/{id}': {
    parameters: [pathId('id')],
    patch: op('Zmiana roli, statusu lub trybu pokazowego użytkownika', {
      operationId: 'updateUser',
      tags: [people],
      description:
        'Administrator. Wymaga step-up. Pole `demo` tylko na serwerze z DEMO_ACCOUNTS=true i nie dla roli administratora (409).',
      requestBody: body('UpdateUser'),
      responses: { ...ok(ref('UserAccount')), ...pick('400', '401', '403', '404', '409') },
    }),
  },
  '/users/{id}/reset-totp': {
    parameters: [pathId('id')],
    post: op('Reset weryfikacji dwuetapowej użytkownika', {
      operationId: 'resetUserTotp',
      tags: [people],
      description:
        'Administrator (nie dla własnego konta). Kasuje sekret i kody, kończy sesje użytkownika. Wymaga step-up.',
      responses: { ...noContent, ...pick('400', '401', '403', '404', '409') },
    }),
  },
  '/invitations': {
    get: op('Oczekujące zaproszenia', {
      operationId: 'listInvitations',
      tags: [invites],
      description: 'Administrator. Także wygasłe (do ponownego wysłania); przyjęte i odwołane znikają.',
      responses: { ...ok(arr(ref('Invitation'))), ...pick('401', '403') },
    }),
    post: op('Nowe zaproszenie', {
      operationId: 'createInvitation',
      tags: [invites],
      description: 'Administrator. Unieważnia poprzednie zaproszenie na ten adres. Wymaga step-up.',
      requestBody: body('CreateInvitation'),
      responses: { ...ok(ref('Invitation'), 'Utworzono', '201'), ...pick('400', '401', '403', '409') },
    }),
  },
  '/invitations/{id}/resend': {
    parameters: [pathId('id')],
    post: op('Ponowne wysłanie zaproszenia', {
      operationId: 'resendInvitation',
      tags: [invites],
      description: 'Administrator. Nowy link i termin ważności. Wymaga step-up.',
      responses: { ...ok(ref('Invitation')), ...pick('400', '401', '403', '404') },
    }),
  },
  '/invitations/{id}/revoke': {
    parameters: [pathId('id')],
    post: op('Odwołanie zaproszenia', {
      operationId: 'revokeInvitation',
      tags: [invites],
      description: 'Administrator. Wymaga step-up.',
      responses: { ...noContent, ...pick('400', '401', '403', '404') },
    }),
  },
  '/invitations/token/{token}': {
    parameters: [pathId('token', { type: 'string' })],
    get: op('Podgląd zaproszenia z linku', {
      operationId: 'getInvitationByToken',
      tags: [invites],
      security: PUBLIC,
      responses: { ...ok(ref('InvitationPreview')), ...pick('404', '429') },
    }),
  },
  '/invitations/token/{token}/accept': {
    parameters: [pathId('token', { type: 'string' })],
    post: op('Przyjęcie zaproszenia', {
      operationId: 'acceptInvitation',
      tags: [invites],
      description:
        'Zakłada konto. Sesja trafia tylko do ciasteczka przeglądarki: aplikacja loguje się potem przez `mobileLogin`.',
      security: PUBLIC,
      requestBody: body('AcceptInvitation'),
      responses: {
        ...ok(ref('AcceptInvitationResult'), 'Konto utworzone', '201'),
        ...pick('400', '404', '409', '429'),
      },
    }),
  },
};

export const accountUi: UiPart = { schemas, paths };
