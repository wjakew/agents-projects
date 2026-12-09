import {
  type ChangePasswordInput,
  changePasswordSchema,
  type LoginInput,
  loginSchema,
  type MeDto,
  requestPasswordResetSchema,
  resetPasswordSchema,
  updatePreferencesSchema,
} from '@ap/shared';
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { type AuthUser, CurrentUser, clientMeta, Public } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AuthService } from './auth.service';
import { SESSION_COOKIE, SessionService } from './session.service';

/** Ostrzejszy limit dla endpointów logowania i resetu hasła (per IP). */
export const authLimit = () =>
  Throttle({ default: { limit: () => Number(process.env.AUTH_RATE_LIMIT ?? 10), ttl: 60_000 } });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @authLimit()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const s = await this.auth.login(body.email, body.password, clientMeta(req));
    res.cookie(SESSION_COOKIE, s.token, this.sessions.cookieOptions(s.expiresAt));
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  /** Wylogowanie ze wszystkich urządzeń, także bieżącego. */
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logoutAll(user);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<MeDto> {
    return this.auth.me(user);
  }

  @Patch('me/preferences')
  preferences(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(updatePreferencesSchema)) body: { notifyEmail?: boolean },
  ): Promise<MeDto> {
    return this.auth.updatePreferences(user, body);
  }

  @authLimit()
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(changePasswordSchema)) body: ChangePasswordInput,
  ) {
    await this.auth.changePassword(user, body.currentPassword, body.newPassword);
  }

  @Public()
  @authLimit()
  @Post('password-reset')
  @HttpCode(204)
  async requestReset(@Body(new ZodPipe(requestPasswordResetSchema)) body: { email: string }) {
    await this.auth.requestPasswordReset(body.email);
  }

  @Public()
  @authLimit()
  @Post('password-reset/:token')
  @HttpCode(204)
  async reset(
    @Param('token') token: string,
    @Body(new ZodPipe(resetPasswordSchema)) body: { password: string },
  ) {
    await this.auth.resetPassword(token, body.password);
  }
}
