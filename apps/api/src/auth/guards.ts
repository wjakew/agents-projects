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
  IS_PUBLIC,
  ROLES_KEY,
} from '../common/decorators';
import { SESSION_COOKIE, SessionService } from './session.service';

/** Token z nagłówka Authorization: Bearer … albo null. */
export function bearer(req: { get(name: string): string | undefined }): string | null {
  const h = req.get('authorization');
  if (!h) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1]! : '';
}

/**
 * Globalny strażnik: każdy endpoint wymaga sesji (ludzie) albo klucza API (agenci), chyba że ma @Public().
 * Agent przechodzi tylko na endpointy oznaczone @AgentAllowed().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly agents: AgentAuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const key = bearer(req);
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
    if (r.user.setup && !this.reflector.getAllAndOverride<boolean>(ALLOW_DURING_SETUP, targets))
      throw new ForbiddenException(
        r.user.setup === 'password'
          ? 'Najpierw ustaw własne hasło w miejsce tymczasowego'
          : 'Najpierw włącz weryfikację dwuetapową (TOTP)',
      );
    if (r.renewed) {
      ctx
        .switchToHttp()
        .getResponse<Response>()
        .cookie(SESSION_COOKIE, token, this.sessions.cookieOptions(r.renewed));
    }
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
