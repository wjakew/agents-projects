import {
  type DevicePreferencesInput,
  devicePreferencesSchema,
  type MobileBootstrapDto,
  type MobileDeviceDto,
  type MobilePushContentDto,
  type MobileStepUpDto,
  type MobileStepUpInput,
  mobileStepUpSchema,
  type NotificationActionInput,
  notificationActionSchema,
  type PushTokenInput,
  pushTokenSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { authLimit } from '../auth/auth.controller';
import { AllowDuringSetup, type AuthUser, CurrentUser, RequireDpop } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { MobileAuthService } from './mobile-auth.service';
import { MobileDevicesService } from './mobile-devices.service';
import { MobileNotificationsService } from './mobile-notifications.service';

/** Sesja i urządzenia zalogowanej aplikacji mobilnej (token ap_mat_). */
@Controller('mobile')
export class MobileSessionController {
  constructor(
    private readonly auth: MobileAuthService,
    private readonly devices: MobileDevicesService,
    private readonly notifications: MobileNotificationsService,
  ) {}

  /** Potwierdzenie kodem TOTP przed operacją wrażliwą (ważne 10 minut). */
  @authLimit()
  @RequireDpop()
  @Post('auth/step-up')
  @HttpCode(200)
  stepUp(
    @CurrentUser() u: AuthUser,
    @Req() req: Request,
    @Body(new ZodPipe(mobileStepUpSchema)) body: MobileStepUpInput,
  ): Promise<MobileStepUpDto> {
    return this.auth.stepUp(u, req, body.code);
  }

  @AllowDuringSetup()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@CurrentUser() u: AuthUser): Promise<void> {
    await this.devices.logoutCurrent(u);
  }

  @Get('bootstrap')
  bootstrap(@CurrentUser() u: AuthUser): Promise<MobileBootstrapDto> {
    return this.devices.bootstrap(u);
  }

  @Get('devices')
  mine(@CurrentUser() u: AuthUser): Promise<MobileDeviceDto[]> {
    return this.devices.mine(u);
  }

  @Patch('devices/current/preferences')
  preferences(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(devicePreferencesSchema)) body: DevicePreferencesInput,
  ): Promise<MobileDeviceDto> {
    return this.devices.preferences(u, body);
  }

  /** Wylogowanie własnego urządzenia (z aplikacji: inne niż bieżące wymaga step-up). */
  @RequireDpop()
  @Delete('devices/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.devices.removeMine(u, id);
  }

  /** Token APNs tego urządzenia (aplikacja wysyła go po każdym uruchomieniu). */
  @Put('devices/current/push')
  registerPush(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(pushTokenSchema)) body: PushTokenInput,
  ): Promise<MobileDeviceDto> {
    return this.devices.registerPush(u, body);
  }

  @Delete('devices/current/push')
  @HttpCode(204)
  async disablePush(@CurrentUser() u: AuthUser): Promise<void> {
    await this.devices.disablePush(u);
  }

  /** Treść dla Notification Service Extension (tryb prywatny). */
  @Get('push/:pushId')
  pushContent(@CurrentUser() u: AuthUser, @Param('pushId') pushId: string): Promise<MobilePushContentDto> {
    if (!/^ap_psh_[A-Za-z0-9_-]{43}$/.test(pushId))
      throw new NotFoundException('Powiadomienie wygasło albo nie masz już do niego dostępu');
    return this.notifications.content(u, pushId);
  }

  /** Akcja z ekranu blokady: przeczytaj, odpowiedz, zaakceptuj albo odrzuć propozycję. */
  @Post('notifications/:id/actions')
  @HttpCode(204)
  async notificationAction(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(notificationActionSchema)) body: NotificationActionInput,
  ): Promise<void> {
    await this.notifications.action(u, id, body);
  }
}
