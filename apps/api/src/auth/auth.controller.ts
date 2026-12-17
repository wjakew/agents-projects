import {
  type ChangePasswordInput,
  changePasswordSchema,
  type DeleteAccountInput,
  deleteAccountSchema,
  type LoginInput,
  type LoginResultDto,
  type LoginTotpInput,
  loginSchema,
  loginTotpSchema,
  type MeDto,
  type RecoveryCodesDto,
  requestPasswordResetSchema,
  resetPasswordSchema,
  setupPasswordSchema,
  type TotpSetupDto,
  totpEnableSchema,
  type UpdatePreferencesInput,
  updatePreferencesSchema,
} from '@ap/shared';
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  AllowDuringSetup,
  type AuthUser,
  CurrentUser,
  clientMeta,
  Public,
  RequireDpop,
  Sensitive,
} from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AuthService } from './auth.service';
import { SESSION_COOKIE, SessionService } from './session.service';
import { TotpService } from './totp.service';

/** Bilet drugiego kroku logowania (TOTP): httpOnly, ważny 5 minut. */
const MFA_COOKIE = 'ap_mfa';

/** Ostrzejszy limit dla endpointów logowania i resetu hasła (per IP). */
export const authLimit = () =>
  Throttle({ default: { limit: () => Number(process.env.AUTH_RATE_LIMIT ?? 10), ttl: 60_000 } });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly totp: TotpService,
  ) {}

  @Public()
  @authLimit()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(loginSchema)) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResultDto> {
    const r = await this.auth.login(body.email, body.password, clientMeta(req));
    if (r.kind === 'totp') {
      res.cookie(MFA_COOKIE, r.ticket, this.sessions.cookieOptions(new Date(Date.now() + 5 * 60_000)));
      return { status: 'totp_required' };
    }
    res.cookie(SESSION_COOKIE, r.token, this.sessions.cookieOptions(r.expiresAt));
    return { status: 'ok' };
  }

  /** Drugi krok logowania: kod z aplikacji ({ code }) albo kod zapasowy ({ recoveryCode }). */
  @Public()
  @authLimit()
  @Post('login/totp')
  @HttpCode(200)
  async loginTotp(
    @Body(new ZodPipe(loginTotpSchema)) body: LoginTotpInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResultDto> {
    const ticket: unknown = req.cookies?.[MFA_COOKIE];
    const s = await this.auth.loginTotp(typeof ticket === 'string' ? ticket : '', body, clientMeta(req));
    res.clearCookie(MFA_COOKIE, { path: '/' });
    res.cookie(SESSION_COOKIE, s.token, this.sessions.cookieOptions(s.expiresAt));
    return { status: 'ok' };
  }

  @AllowDuringSetup()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(user);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  /**
   * Usunięcie własnego konta (ADR-027, wytyczna App Store 5.1.1(v)). Potwierdzenie hasłem i kodem w treści,
   * więc bez step-upu; z aplikacji z dowodem DPoP. Dostępne też w trakcie konfiguracji konta.
   */
  @AllowDuringSetup()
  @RequireDpop()
  @authLimit()
  @Post('account/delete')
  @HttpCode(204)
  async deleteAccount(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(deleteAccountSchema)) body: DeleteAccountInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.deleteAccount(user, body, clientMeta(req));
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  /** Wylogowanie ze wszystkich urządzeń, także bieżącego. */
  @AllowDuringSetup()
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logoutAll(user);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @AllowDuringSetup()
  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<MeDto> {
    return this.auth.me(user);
  }

  @Patch('me/preferences')
  preferences(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(updatePreferencesSchema)) body: UpdatePreferencesInput,
  ): Promise<MeDto> {
    return this.auth.updatePreferences(user, body);
  }

  /** Z aplikacji mobilnej wymaga step-up. */
  @Sensitive()
  @authLimit()
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(changePasswordSchema)) body: ChangePasswordInput,
  ) {
    await this.auth.changePassword(user, body.currentPassword, body.newPassword);
  }

  /** Własne hasło w miejsce tymczasowego od administratora (pierwszy krok konfiguracji konta). */
  @AllowDuringSetup()
  @authLimit()
  @Post('setup/password')
  @HttpCode(204)
  async setupPassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(setupPasswordSchema)) body: { newPassword: string },
  ) {
    await this.auth.setupPassword(user, body.newPassword);
  }

  /** Nowy sekret TOTP do zeskanowania (ważny 15 minut, do potwierdzenia kodem). */
  @AllowDuringSetup()
  @Post('totp/setup')
  @HttpCode(200)
  totpSetup(@CurrentUser() user: AuthUser): Promise<TotpSetupDto> {
    return this.totp.setup(user);
  }

  /** Potwierdzenie pierwszym kodem: włącza TOTP i zwraca kody zapasowe (pokazywane jeden raz). */
  @AllowDuringSetup()
  @authLimit()
  @Post('totp/enable')
  @HttpCode(200)
  totpEnable(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(totpEnableSchema)) body: { code: string },
  ): Promise<RecoveryCodesDto> {
    return this.totp.enable(user, body.code);
  }

  /** Nowe kody zapasowe; poprzednie przestają działać. */
  @authLimit()
  @Post('totp/recovery-codes')
  @HttpCode(200)
  regenerateCodes(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(totpEnableSchema)) body: { code: string },
  ): Promise<RecoveryCodesDto> {
    return this.totp.regenerateCodes(user, body.code);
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
