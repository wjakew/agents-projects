import type { AccountSetup, AgentMode, AgentPermissions, AgentScopeMode, Role } from '@ap/shared';
import { createParamDecorator, type ExecutionContext, ForbiddenException, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** Zalogowany człowiek (sesja w ciasteczku). */
export interface AuthUser {
  kind: 'user';
  id: string;
  email: string;
  name: string;
  role: Role;
  avatarColor: string;
  /** Sesja przeglądarki (sessions.id) albo urządzenie aplikacji mobilnej (mobile_devices.id). */
  sessionId: string;
  /** Wymagany krok konfiguracji konta (hasło tymczasowe, TOTP); do tego czasu działa tylko część endpointów. */
  setup: AccountSetup | null;
  /** Konto pokazowe z działającym zwolnieniem z TOTP (ADR-026): flaga, DEMO_ACCOUNTS=true i rola inna niż admin. */
  demo?: boolean;
  /** Ustawione dla żądań z aplikacji mobilnej (token ap_mat_, ADR-022). */
  mobile?: MobileContext;
}

/** Urządzenie, z którego przyszło żądanie aplikacji mobilnej. */
export interface MobileContext {
  deviceId: string;
  appVersion: string;
  /** Ostatnie potwierdzenie tożsamości kodem TOTP (logowanie albo step-up). */
  authTime: Date;
  /** Odcisk klucza DPoP urządzenia. */
  jkt: string;
}

/** Która sesja należy do żądania: do wylogowania „pozostałych urządzeń” bez bieżącego. */
export type SessionRef = { channel: 'web' | 'mobile'; id: string };
export const sessionRef = (u: AuthUser): SessionRef => ({
  channel: u.mobile ? 'mobile' : 'web',
  id: u.sessionId,
});

/** Zakres obiektów agenta, rozwinięty do sprawdzania uprawnień. */
export interface AgentScope {
  mode: AgentScopeMode;
  /** Dla mode=projects: id projektów. */
  projectIds: string[];
  /** Dla mode=lead: id lidera. */
  leadId: string | null;
  standalone: boolean;
}

/** Agent uwierzytelniony kluczem API (Authorization: Bearer ap_live_…). */
export interface AgentActor {
  kind: 'agent';
  id: string;
  name: string;
  avatarColor: string;
  keyId: string;
  keyPrefix: string;
  keyExpiresAt: Date | null;
  permissions: AgentPermissions;
  scope: AgentScope;
  /** draft: zapisy stają się propozycjami do akceptacji. */
  mode: AgentMode;
  /** Agent sam zarządza swoimi webhookami (API i MCP). */
  selfWebhooks: boolean;
}

export type Actor = AuthUser | AgentActor;
export type AuthedRequest = Request & { user?: AuthUser; actor?: Actor };

export const IS_PUBLIC = 'isPublic';
/** Endpoint dostępny bez sesji. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ALLOW_DURING_SETUP = 'allowDuringSetup';
/** Endpoint dostępny także przed dokończeniem konfiguracji konta (zmiana hasła tymczasowego, włączenie TOTP). */
export const AllowDuringSetup = () => SetMetadata(ALLOW_DURING_SETUP, true);

export const ROLES_KEY = 'roles';
/** Endpoint tylko dla wskazanych ról ludzi. Agentów zawsze odrzuca. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const AGENT_ALLOWED = 'agentAllowed';
/**
 * Endpoint dostępny także dla agentów. Domyślnie agent dostaje 403 wszędzie poza oznaczonymi
 * kontrolerami, a szczegóły (typ obiektu, akcja, zakres) sprawdzają serwisy.
 */
export const AgentAllowed = () => SetMetadata(AGENT_ALLOWED, true);

export const REQUIRE_DPOP = 'requireDpop';
/** Żądania z aplikacji mobilnej muszą mieć dowód DPoP (przeglądarki i agentów nie dotyczy). */
export const RequireDpop = () => SetMetadata(REQUIRE_DPOP, true);

export const SENSITIVE = 'sensitive';
/**
 * Operacja wrażliwa: z aplikacji mobilnej wymaga DPoP i potwierdzenia kodem TOTP z ostatnich 10 minut
 * (POST /mobile/auth/step-up). Sesji przeglądarki nie dotyczy.
 */
export const Sensitive = () => SetMetadata(SENSITIVE, true);

/** Zalogowany człowiek. Na endpointach agentów użyj CurrentActor. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (req.actor?.kind === 'agent')
    throw new ForbiddenException('Ten endpoint jest dostępny tylko w aplikacji');
  if (!req.user) throw new Error('CurrentUser użyty na publicznym endpointcie');
  return req.user;
});

/** Człowiek albo agent. */
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const actor = ctx.switchToHttp().getRequest<AuthedRequest>().actor;
  if (!actor) throw new Error('CurrentActor użyty na publicznym endpointcie');
  return actor;
});

export const clientMeta = (req: Request) => ({
  ip: req.ip ?? null,
  userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
});
