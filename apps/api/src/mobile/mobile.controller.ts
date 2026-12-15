import {
  compareAppVersions,
  MOBILE_API_VERSIONS,
  MOBILE_SERVICE_ID,
  type MobileHandshakeDto,
  type MobileServerInfoDto,
  parseAppVersionHeader,
} from '@ap/shared';
import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../common/decorators';
import { APP_VERSION } from '../telemetry';
import { isoOrNull } from '../work/common';
import { AppKeysService } from './app-keys.service';
import { type MobileSettingsRow, MobileSettingsService } from './mobile-settings.service';

export const APP_KEY_HEADER = 'x-app-key';
export const APP_VERSION_HEADER = 'x-app-version';

/** 426 z typem /problems/app-outdated, gdy aplikacja podała wersję niższą niż minimalna. */
export function assertAppVersion(req: Request, s: MobileSettingsRow) {
  const v = parseAppVersionHeader(req.get(APP_VERSION_HEADER));
  if (v && compareAppVersions(v.version, s.minAppVersion) < 0)
    throw new HttpException(
      {
        detail: `Ta wersja aplikacji (${v.version}) nie jest już obsługiwana. Zaktualizuj aplikację do wersji ${s.minAppVersion} lub nowszej.`,
        extensions: { type: '/problems/app-outdated', minAppVersion: s.minAppVersion },
      },
      426,
    );
}

/** Połączenie aplikacji mobilnej z serwerem (ADR-022): wizytówka i sprawdzenie klucza aplikacji. */
@Public()
@Controller('mobile')
export class MobileController {
  private readonly log = new Logger('Mobile');

  constructor(
    private readonly settings: MobileSettingsService,
    private readonly keys: AppKeysService,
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
    const s = await this.settings.row();
    if (!s.enabled) throw new ForbiddenException('Aplikacja mobilna jest wyłączona na tym serwerze');
    assertAppVersion(req, s);
    const key = await this.keys.validate(req.get(APP_KEY_HEADER));
    if (!key) {
      // Bez sekretu w logu: tylko to, czy nagłówek w ogóle był.
      this.log.warn(`mobile.handshake_failed ip=${req.ip} header=${req.get(APP_KEY_HEADER) ? 'yes' : 'no'}`);
      throw new UnauthorizedException('Nieprawidłowy, wygasły lub odwołany klucz aplikacji');
    }
    return {
      instanceId: s.instanceId,
      name: s.name,
      appKey: { name: key.name, prefix: key.prefix, expiresAt: isoOrNull(key.graceUntil ?? key.expiresAt) },
      policy: MobileSettingsService.policy(s),
      // Push dochodzi w fazie M3.
      push: { available: false },
      time: new Date().toISOString(),
    };
  }
}
