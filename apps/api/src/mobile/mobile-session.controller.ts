import {
  type DevicePreferencesInput,
  devicePreferencesSchema,
  type MobileBootstrapDto,
  type MobileDeviceDto,
  type MobileStepUpDto,
  type MobileStepUpInput,
  mobileStepUpSchema,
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
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { authLimit } from '../auth/auth.controller';
import { AllowDuringSetup, type AuthUser, CurrentUser, RequireDpop } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { MobileAuthService } from './mobile-auth.service';
import { MobileDevicesService } from './mobile-devices.service';

/** Sesja i urządzenia zalogowanej aplikacji mobilnej (token ap_mat_). */
@Controller('mobile')
export class MobileSessionController {
  constructor(
    private readonly auth: MobileAuthService,
    private readonly devices: MobileDevicesService,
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
}
