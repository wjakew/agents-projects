import { Global, Module } from '@nestjs/common';
import { MailAdminController, MailWebhookController } from './mail.controller';
import { MailService } from './mail.service';
import { MailAdminService } from './mail-admin.service';
import { MailSettingsService } from './mail-settings.service';
import { NotificationPolicyService } from './notification-policy.service';

/**
 * Poczta i powiadomienia (ADR-023): wysyłka z dziennikiem i ponowieniami, dostawca w panelu, blokady adresów,
 * szablony i zasady kanałów powiadomień. Globalny: wysyłają z niego zaproszenia, logowanie i worker.
 */
@Global()
@Module({
  controllers: [MailAdminController, MailWebhookController],
  providers: [MailService, MailSettingsService, MailAdminService, NotificationPolicyService],
  exports: [MailService, MailSettingsService, NotificationPolicyService],
})
export class MailModule {}
