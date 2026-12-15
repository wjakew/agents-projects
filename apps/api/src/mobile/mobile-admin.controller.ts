import {
  type AppKeyDto,
  type CreateAppKeyInput,
  type CreatedAppKeyDto,
  createAppKeySchema,
  type MobileSettingsDto,
  type RevokeAppKeyInput,
  type RotateAppKeyInput,
  revokeAppKeySchema,
  rotateAppKeySchema,
  type UpdateMobileSettingsInput,
  updateMobileSettingsSchema,
} from '@ap/shared';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { type AuthUser, CurrentUser, Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AppKeysService } from './app-keys.service';
import { MobileSettingsService } from './mobile-settings.service';

/**
 * Administracja → Aplikacja: klucze aplikacji i zasady. Tylko administrator, tylko w aplikacji (agenci: 403).
 * Step-up (świeży kod TOTP) i DPoP dla sesji mobilnych dochodzą w fazie M2 razem z sesjami.
 */
@Roles('admin')
@Controller('mobile/admin')
export class MobileAdminController {
  constructor(
    private readonly keys: AppKeysService,
    private readonly settings: MobileSettingsService,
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
}
