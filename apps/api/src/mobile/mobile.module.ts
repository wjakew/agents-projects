import { Global, Module } from '@nestjs/common';
import { CollabModule } from '../collab/collab.module';
import { WorkModule } from '../work/work.module';
import { AppKeysService } from './app-keys.service';
import { MobileController } from './mobile.controller';
import { MobileAdminController } from './mobile-admin.controller';
import { MobileAuthService } from './mobile-auth.service';
import { MobileDevicesService } from './mobile-devices.service';
import { MobileNotificationsService } from './mobile-notifications.service';
import { MobileSessionController } from './mobile-session.controller';
import { MobileSettingsService } from './mobile-settings.service';
import { PushService } from './push.service';

/**
 * Aplikacja mobilna iOS (ADR-022): klucze aplikacji, zasady, połączenie, sesje (DPoP, step-up), urządzenia
 * i powiadomienia push (APNs).
 * Globalny, bo AuthGuard i strumień SSE sprawdzają tokeny aplikacji.
 */
@Global()
@Module({
  imports: [WorkModule, CollabModule],
  controllers: [MobileController, MobileSessionController, MobileAdminController],
  providers: [
    AppKeysService,
    MobileSettingsService,
    MobileAuthService,
    MobileDevicesService,
    MobileNotificationsService,
    PushService,
  ],
  exports: [AppKeysService, MobileSettingsService, MobileAuthService, PushService],
})
export class MobileModule {}
