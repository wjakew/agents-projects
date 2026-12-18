import {
  MOBILE_API_VERSIONS,
  MOBILE_SERVICE_ID,
  type MobileAttestChallengeDto,
  type MobileHandshakeDto,
  type MobileLoginInput,
  type MobileLoginResultDto,
  type MobileLoginTotpInput,
  type MobileRefreshInput,
  type MobileServerInfoDto,
  type MobileTokensDto,
  mobileLoginSchema,
  mobileLoginTotpSchema,
  mobileRefreshSchema,
} from '@ap/shared';
import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { authLimit } from '../auth/auth.controller';
import { Public } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { APP_VERSION } from '../telemetry';
import { isoOrNull } from '../work/common';
import { MobileAuthService } from './mobile-auth.service';
import { MobileSettingsService, pushActive } from './mobile-settings.service';

/** Połączenie aplikacji mobilnej z serwerem (ADR-022): wizytówka i sprawdzenie klucza aplikacji. */
@Public()
@Controller('mobile')
export class MobileController {
  constructor(
    private readonly settings: MobileSettingsService,
    private readonly auth: MobileAuthService,
  ) {}

  /** Wizytówka serwera: bez danych wrażliwych, także przy wyłączonej aplikacji mobilnej. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('server')
  async server(): Promise<MobileServerInfoDto> {
    const s = await this.settings.row();
    return {
      service: MOBILE_SERVICE_ID,
      instanceId: s.instanceId,
      name: s.name,
      version: APP_VERSION,
      api: { current: MOBILE_API_VERSIONS[0], supported: [...MOBILE_API_VERSIONS] },
      mobile: { enabled: s.enabled, minAppVersion: s.minAppVersion },
      time: new Date().toISOString(),
    };
  }

  /** Sprawdza klucz aplikacji (X-App-Key) i zwraca zasady instancji. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('handshake')
  @HttpCode(200)
  async handshake(@Req() req: Request): Promise<MobileHandshakeDto> {
    const { settings: s, key } = await this.auth.gate(req);
    return {
      instanceId: s.instanceId,
      name: s.name,
      appKey: { name: key.name, prefix: key.prefix, expiresAt: isoOrNull(key.graceUntil ?? key.expiresAt) },
      policy: MobileSettingsService.policy(s),
      // Aplikacja prosi o zgodę na powiadomienia tylko, gdy serwer może je wysłać.
      push: { available: pushActive(s) },
      attest: { available: !!s.appId },
      time: new Date().toISOString(),
    };
  }

  /** Jednorazowe wyzwanie do App Attest (clientDataHash = SHA-256 z `${challenge}.${jkt}`). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('attest/challenge')
  @HttpCode(200)
  attestChallenge(@Req() req: Request): Promise<MobileAttestChallengeDto> {
    return this.auth.attestChallenge(req);
  }

  /** Pierwszy krok logowania: e-mail i hasło, klucz publiczny DPoP urządzenia (i App Attest). */
  @authLimit()
  @Post('auth/login')
  @HttpCode(200)
  login(
    @Req() req: Request,
    @Body(new ZodPipe(mobileLoginSchema)) body: MobileLoginInput,
  ): Promise<MobileLoginResultDto> {
    return this.auth.login(req, body);
  }

  /** Drugi krok: bilet z pierwszego kroku i kod TOTP albo kod zapasowy; DPoP tym samym kluczem. */
  @authLimit()
  @Post('auth/login/totp')
  @HttpCode(200)
  loginTotp(
    @Req() req: Request,
    @Body(new ZodPipe(mobileLoginTotpSchema)) body: MobileLoginTotpInput,
  ): Promise<MobileLoginResultDto> {
    return this.auth.loginTotp(req, body);
  }

  /** Nowa para tokenów; poprzedni refresh token przestaje działać. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('auth/refresh')
  @HttpCode(200)
  refresh(
    @Req() req: Request,
    @Body(new ZodPipe(mobileRefreshSchema)) body: MobileRefreshInput,
  ): Promise<MobileTokensDto> {
    return this.auth.refresh(req, body.refreshToken);
  }
}
