import { Module } from '@nestjs/common';
import { AppKeysService } from './app-keys.service';
import { MobileController } from './mobile.controller';
import { MobileAdminController } from './mobile-admin.controller';
import { MobileSettingsService } from './mobile-settings.service';

/** Aplikacja mobilna iOS (ADR-022). Faza M1: klucze aplikacji, zasady, wizytówka i handshake. */
@Module({
  controllers: [MobileController, MobileAdminController],
  providers: [AppKeysService, MobileSettingsService],
  exports: [AppKeysService, MobileSettingsService],
})
export class MobileModule {}
