import {
  MAIL_TEMPLATE_KINDS,
  type MailDeliveryDto,
  type MailDeliveryPageDto,
  type MailDeliveryQuery,
  type MailDnsDto,
  type MailOverviewDto,
  type MailSettingsDto,
  type MailSuppressionDto,
  type MailSuppressionInput,
  type MailTemplateKind,
  type MailTemplatesDto,
  type MailTestResultDto,
  mailDeliveryQuerySchema,
  mailSuppressionSchema,
  type NotificationPolicyDto,
  type UpdateMailSettingsInput,
  type UpdateMailTemplateInput,
  type UpdateNotificationPolicyInput,
  updateMailSettingsSchema,
  updateMailTemplateSchema,
  updateNotificationPolicySchema,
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
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { type AuthUser, CurrentUser, Public, Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { MailAdminService } from './mail-admin.service';
import { NotificationPolicyService } from './notification-policy.service';

const templateKind = (k: string): MailTemplateKind => {
  if (!(MAIL_TEMPLATE_KINDS as readonly string[]).includes(k))
    throw new NotFoundException('Nie ma takiego szablonu');
  return k as MailTemplateKind;
};

/** Administracja → Poczta i powiadomienia (ADR-023). Tylko administrator; agent dostaje 403. */
@Roles('admin')
@Controller('admin')
export class MailAdminController {
  constructor(
    private readonly mail: MailAdminService,
    private readonly policy: NotificationPolicyService,
  ) {}

  @Get('mail/overview')
  overview(): Promise<MailOverviewDto> {
    return this.mail.overview();
  }

  @Get('mail/settings')
  settings(): Promise<MailSettingsDto> {
    return this.mail.getSettings();
  }

  /** Hasło SMTP jest szyfrowane w bazie i nigdy nie wraca w odpowiedzi. */
  @Put('mail/settings')
  updateSettings(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(updateMailSettingsSchema)) b: UpdateMailSettingsInput,
  ): Promise<MailSettingsDto> {
    return this.mail.updateSettings(u, b);
  }

  @Post('mail/test')
  @HttpCode(200)
  test(@CurrentUser() u: AuthUser): Promise<MailTestResultDto> {
    return this.mail.test(u);
  }

  @Get('mail/dns')
  dns(): Promise<MailDnsDto> {
    return this.mail.dns();
  }

  @Get('mail/deliveries')
  deliveries(
    @Query(new ZodPipe(mailDeliveryQuerySchema)) q: MailDeliveryQuery,
  ): Promise<MailDeliveryPageDto> {
    return this.mail.deliveries(q);
  }

  @Post('mail/deliveries/:id/retry')
  @HttpCode(200)
  retry(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<MailDeliveryDto> {
    return this.mail.retry(u, id);
  }

  @Get('mail/suppressions')
  suppressions(): Promise<MailSuppressionDto[]> {
    return this.mail.suppressions();
  }

  @Post('mail/suppressions')
  @HttpCode(200)
  suppress(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(mailSuppressionSchema)) b: MailSuppressionInput,
  ): Promise<MailSuppressionDto[]> {
    return this.mail.addSuppression(u, b.email);
  }

  @Delete('mail/suppressions/:email')
  unsuppress(@CurrentUser() u: AuthUser, @Param('email') email: string): Promise<MailSuppressionDto[]> {
    return this.mail.removeSuppression(u, email);
  }

  @Get('mail/templates')
  templates(): Promise<MailTemplatesDto> {
    return this.mail.templates();
  }

  @Put('mail/templates/:kind')
  updateTemplate(
    @CurrentUser() u: AuthUser,
    @Param('kind') kind: string,
    @Body(new ZodPipe(updateMailTemplateSchema)) b: UpdateMailTemplateInput,
  ): Promise<MailTemplatesDto> {
    return this.mail.updateTemplate(u, templateKind(kind), b);
  }

  @Delete('mail/templates/:kind')
  resetTemplate(@CurrentUser() u: AuthUser, @Param('kind') kind: string): Promise<MailTemplatesDto> {
    return this.mail.resetTemplate(u, templateKind(kind));
  }

  @Get('notifications/policy')
  getPolicy(): Promise<NotificationPolicyDto> {
    return this.policy.get();
  }

  @Put('notifications/policy')
  updatePolicy(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(updateNotificationPolicySchema)) b: UpdateNotificationPolicyInput,
  ): Promise<NotificationPolicyDto> {
    return this.policy.update(u, b);
  }
}

/** Zwroty i skargi od dostawcy. Bez sesji: sekret w adresie (losowy, 240 bitów), porównanie w stałym czasie. */
@Public()
@Controller('mail/webhooks')
export class MailWebhookController {
  constructor(private readonly mail: MailAdminService) {}

  @Post(':provider/:secret')
  @HttpCode(204)
  async receive(@Param('provider') provider: string, @Param('secret') secret: string, @Body() body: unknown) {
    if (provider !== 'brevo' || !(await this.mail.checkWebhook(provider, secret)))
      throw new NotFoundException('Nie znaleziono');
    await this.mail.brevoEvents(body);
  }
}
