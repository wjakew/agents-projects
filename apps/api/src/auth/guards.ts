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
import { type AuthedRequest, IS_PUBLIC, ROLES_KEY } from '../common/decorators';
import { SESSION_COOKIE, SessionService } from './session.service';

/** Globalny strażnik: każdy endpoint wymaga sesji, chyba że ma @Public(). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || !token) throw new UnauthorizedException('Zaloguj się, aby kontynuować');
    const r = await this.sessions.validate(token);
    if (!r) throw new UnauthorizedException('Sesja wygasła, zaloguj się ponownie');
    req.user = r.user;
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
