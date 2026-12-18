import {
  type AdminMobileDeviceDto,
  type AppKeyDto,
  type CreateAppKeyInput,
  type CreatedAppKeyDto,
  createAppKeySchema,
  type MobileSettingsDto,
  type PushCredentialsInput,
  type PushCredentialsStatusDto,
  type PushModeInput,
  type PushRelayInput,
  type PushTestResultDto,
  pushCredentialsSchema,
  pushModeSchema,
  pushRelaySchema,
  type RevokeAppKeyInput,
  type RotateAppKeyInput,
  revokeAppKeySchema,
  rotateAppKeySchema,
  type UpdateMobileSettingsInput,
  updateMobileSettingsSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { type AuthUser, CurrentUser, Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AppKeysService } from './app-keys.service';
import { MobileDevicesService } from './mobile-devices.service';
import { MobileSettingsService } from './mobile-settings.service';
import { PushService } from './push.service';

/**
 * Administracja → Aplikacja: klucze aplikacji, zasady i urządzenia. Tylko administrator, bez agentów (403).
 * Z aplikacji mobilnej AuthGuard wymaga DPoP, a przy zmianach także step-up (kod TOTP z ostatnich 10 minut).
 */
@Roles('admin')
@Controller('mobile/admin')
export class MobileAdminController {
  constructor(
    private readonly keys: AppKeysService,
    private readonly settings: MobileSettingsService,
    private readonly devices: MobileDevicesService,
    private readonly push: PushService,
  ) {}

  @Get('keys')
  listKeys(): Promise<AppKeyDto[]> {
    return this.keys.list();
  }

  @Post('keys')
  createKey(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(createAppKeySchema)) b: CreateAppKeyInput,
  ): Promise<CreatedAppKeyDto> {
    return this.keys.create(u, b);
  }

  @Post('keys/:id/rotate')
  rotateKey(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(rotateAppKeySchema)) b: RotateAppKeyInput,
  ): Promise<CreatedAppKeyDto> {
    return this.keys.rotate(u, id, b);
  }

  @Post('keys/:id/revoke')
  @HttpCode(200)
  revokeKey(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(revokeAppKeySchema)) b: RevokeAppKeyInput,
  ): Promise<AppKeyDto> {
    return this.keys.revoke(u, id, b);
  }

  @Get('settings')
  getSettings(): Promise<MobileSettingsDto> {
    return this.settings.get();
  }

  @Patch('settings')
  updateSettings(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(updateMobileSettingsSchema)) b: UpdateMobileSettingsInput,
  ): Promise<MobileSettingsDto> {
    return this.settings.update(u, b);
  }

  @Get('devices')
  listDevices(
    @Query('userId', new ParseUUIDPipe({ optional: true })) userId?: string,
    @Query('appKeyId', new ParseUUIDPipe({ optional: true })) appKeyId?: string,
    @Query('status') status?: string,
  ): Promise<AdminMobileDeviceDto[]> {
    return this.devices.adminList({
      userId,
      appKeyId,
      status: status === 'revoked' || status === 'all' ? status : 'active',
    });
  }

  @Post('devices/:id/revoke')
  @HttpCode(204)
  async revokeDevice(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.devices.adminRevoke(u, id);
  }

  /** Klucz .p8 jest szyfrowany w bazie i nigdy nie wraca w odpowiedzi. */
  @Put('push-credentials')
  savePush(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(pushCredentialsSchema)) b: PushCredentialsInput,
  ): Promise<PushCredentialsStatusDto> {
    return this.push.saveCredentials(u, b);
  }

  @Delete('push-credentials')
  removePush(@CurrentUser() u: AuthUser): Promise<PushCredentialsStatusDto> {
    return this.push.removeCredentials(u);
  }

  /** Przekaźnik push wydawcy (ADR-031): klucz sprawdzany w przekaźniku przed zapisem, nigdy nie wraca. */
  @Put('push-relay')
  saveRelay(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(pushRelaySchema)) b: PushRelayInput,
  ): Promise<PushCredentialsStatusDto> {
    return this.push.saveRelay(u, b);
  }

  @Delete('push-relay')
  removeRelay(@CurrentUser() u: AuthUser): Promise<PushCredentialsStatusDto> {
    return this.push.removeRelay(u);
  }

  @Put('push-mode')
  setPushMode(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(pushModeSchema)) b: PushModeInput,
  ): Promise<PushCredentialsStatusDto> {
    return this.push.setMode(u, b);
  }

  @Post('push-credentials/test')
  @HttpCode(200)
  testPush(@CurrentUser() u: AuthUser): Promise<PushTestResultDto> {
    return this.push.test(u);
  }
}
