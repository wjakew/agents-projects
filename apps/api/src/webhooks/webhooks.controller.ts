import {
  type CreatedWebhookDto,
  type CreateWebhookInput,
  createWebhookSchema,
  type UpdateWebhookInput,
  updateWebhookSchema,
  type WebhookDeliveryDto,
  type WebhookDto,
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
  Query,
} from '@nestjs/common';
import { type Actor, AgentAllowed, CurrentActor } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { WebhooksService } from './webhooks.service';

const uuid = new ParseUUIDPipe();

/** Webhooki: agent zarządza swoimi (klucz API), administrator wszystkimi (?agentId=). */
@AgentAllowed()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly svc: WebhooksService) {}

  @Get()
  list(@CurrentActor() a: Actor, @Query('agentId') agentId?: string): Promise<WebhookDto[]> {
    return this.svc.list(a, agentId);
  }

  @Post()
  create(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(createWebhookSchema)) b: CreateWebhookInput,
  ): Promise<CreatedWebhookDto> {
    return this.svc.create(a, b);
  }

  @Get(':id')
  get(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<WebhookDto> {
    return this.svc.get(a, id);
  }

  @Patch(':id')
  update(
    @CurrentActor() a: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(updateWebhookSchema)) b: UpdateWebhookInput,
  ): Promise<WebhookDto> {
    return this.svc.update(a, id, b);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<void> {
    return this.svc.remove(a, id);
  }

  @Post(':id/rotate-secret')
  rotate(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<CreatedWebhookDto> {
    return this.svc.rotateSecret(a, id);
  }

  @Post(':id/test')
  test(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<WebhookDeliveryDto> {
    return this.svc.test(a, id);
  }

  @Get(':id/deliveries')
  deliveries(
    @CurrentActor() a: Actor,
    @Param('id', uuid) id: string,
    @Query('limit') limit?: string,
  ): Promise<WebhookDeliveryDto[]> {
    return this.svc.deliveries(a, id, limit ? Number(limit) || 50 : 50);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  retry(
    @CurrentActor() a: Actor,
    @Param('id', uuid) id: string,
    @Param('deliveryId', uuid) deliveryId: string,
  ): Promise<WebhookDeliveryDto> {
    return this.svc.retry(a, id, deliveryId);
  }
}
