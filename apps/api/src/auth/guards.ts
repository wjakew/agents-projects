import type { Role } from '@ap/shared';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { AgentAuthService } from '../agents/agent-auth.service';
import {
  AGENT_ALLOWED,
  ALLOW_DURING_SETUP,
  type AuthedRequest,
  type AuthUser,
  IS_PUBLIC,
  REQUIRE_DPOP,
  ROLES_KEY,
  SENSITIVE,
} from '../common/decorators';
import { requestContext } from '../common/request-context';
import { isMobileAccessToken, MobileAuthService } from '../mobile/mobile-auth.service';
import { SESSION_COOKIE, SessionService } from './session.service';

/** Token z nagłówka Authorization: Bearer … albo null. */
export function bearer(req: { get(name: string): string | undefined }): string | null {
  const h = req.get('authorization');
  if (!h) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1]! : '';
}

/**
 * Globalny strażnik: każdy endpoint wymaga sesji (ludzie: ciasteczko w przeglądarce albo token ap_mat_
 * z aplikacji mobilnej) albo klucza API (agenci), chyba że ma @Public(). Agent przechodzi tylko na endpointy
 * oznaczone @AgentAllowed().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly agents: AgentAuthService,
    private readonly mobile: MobileAuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const key = bearer(req);
    if (isMobileAccessToken(key)) return this.mobileUser(ctx, req, key, targets);
    if (key !== null) {
      const r = key ? await this.agents.validate(key, req.ip) : null;
      if (!r) throw new UnauthorizedException('Nieprawidłowy, wygasły lub odwołany klucz API');
      // Aktor ustawiony także przy odmowie: błąd trafia do statystyk agenta.
      if ('ipDenied' in r) {
        req.actor = r.actor;
        throw new ForbiddenException(`Ten klucz API nie jest dozwolony z adresu ${req.ip}`);
      }
      req.actor = r;
      if (!this.reflector.getAllAndOverride<boolean>(AGENT_ALLOWED, targets))
        throw new ForbiddenException('Ten endpoint nie jest dostępny dla agentów');
      return true;
    }
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || !token) throw new UnauthorizedException('Zaloguj się, aby kontynuować');
    const r = await this.sessions.validate(token);
    if (!r) throw new UnauthorizedException('Sesja wygasła, zaloguj się ponownie');
    req.user = r.user;
    req.actor = r.user;
    this.assertSetup(r.user, targets);
    if (r.renewed) {
      ctx
        .switchToHttp()
        .getResponse<Response>()
        .cookie(SESSION_COOKIE, token, this.sessions.cookieOptions(r.renewed));
    }
    return true;
  }

  private assertSetup(u: AuthUser, targets: Parameters<Reflector['getAllAndOverride']>[1]) {
    if (u.setup && !this.reflector.getAllAndOverride<boolean>(ALLOW_DURING_SETUP, targets))
      throw new ForbiddenException(
        u.setup === 'password'
          ? 'Najpierw ustaw własne hasło w miejsce tymczasowego'
          : 'Najpierw włącz weryfikację dwuetapową (TOTP)',
      );
  }

  /**
   * Aplikacja mobilna (ADR-022): te same endpointy i uprawnienia co przeglądarka. Dodatkowo DPoP na
   * endpointach z @RequireDpop() i administracyjnych, a na wrażliwych (@Sensitive() i każda zmiana
   * administracyjna) świeże potwierdzenie kodem TOTP (step-up).
   */
  private async mobileUser(
    ctx: ExecutionContext,
    req: AuthedRequest,
    token: string,
    targets: Parameters<Reflector['getAllAndOverride']>[1],
  ): Promise<boolean> {
    const admin = !!this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets)?.length;
    const write = req.method !== 'GET' && req.method !== 'HEAD';
    const sensitive = !!this.reflector.getAllAndOverride<boolean>(SENSITIVE, targets) || (admin && write);
    const dpop = sensitive || admin || !!this.reflector.getAllAndOverride<boolean>(REQUIRE_DPOP, targets);
    const user = await this.mobile.authenticate(ctx.switchToHttp().getRequest(), token, dpop);
    req.user = user;
    req.actor = user;
    const store = requestContext.getStore();
    if (store)
      store.mobile = {
        userId: user.id,
        deviceId: user.mobile!.deviceId,
        appVersion: user.mobile!.appVersion,
      };
    this.assertSetup(user, targets);
    if (sensitive) MobileAuthService.assertFreshAuth(user);
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles?.length) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user || !roles.includes(user.role))
      throw new ForbiddenException('Ta operacja wymaga roli administratora');
    return true;
  }
}
