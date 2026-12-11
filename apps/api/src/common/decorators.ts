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
  sessionId: string;
  /** Wymagany krok konfiguracji konta (hasło tymczasowe, TOTP); do tego czasu działa tylko część endpointów. */
  setup: AccountSetup | null;
}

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
