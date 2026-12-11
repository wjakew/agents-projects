import {
  type AgentAuditPageDto,
  type AgentAuditQuery,
  type AgentDto,
  type AgentUsageDto,
  agentAuditQuerySchema,
  type CreateAgentInput,
  type CreatedAgentDto,
  type CreatedKeyDto,
  type CreateKeyInput,
  createAgentSchema,
  createKeySchema,
  type RevokeAllKeysDto,
  type RotateKeyInput,
  rotateKeySchema,
  type UpdateAgentInput,
  type UpdateKeyInput,
  type UsageQuery,
  updateAgentSchema,
  updateKeySchema,
  usageQuerySchema,
  type WhoAmIDto,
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
import {
  type Actor,
  AgentAllowed,
  type AuthUser,
  CurrentActor,
  CurrentUser,
  Roles,
} from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AgentsService } from './agents.service';

/** Zarządzanie agentami i kluczami: tylko administrator, tylko w aplikacji. */
@Roles('admin')
@Controller('agents')
export class AgentsController {
  constructor(private readonly svc: AgentsService) {}

  @Get()
  list(): Promise<AgentDto[]> {
    return this.svc.list();
  }

  @Post()
  create(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(createAgentSchema)) b: CreateAgentInput,
  ): Promise<CreatedAgentDto> {
    return this.svc.create(u, b);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<AgentDto> {
    return this.svc.get(id);
  }

  @Patch(':id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(updateAgentSchema)) b: UpdateAgentInput,
  ): Promise<AgentDto> {
    return this.svc.update(u, id, b);
  }

  @Post(':id/keys')
  createKey(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(createKeySchema)) b: CreateKeyInput,
  ): Promise<CreatedKeyDto> {
    return this.svc.createKey(u, id, b);
  }

  @Patch(':id/keys/:keyId')
  updateKey(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('keyId', new ParseUUIDPipe()) keyId: string,
    @Body(new ZodPipe(updateKeySchema)) b: UpdateKeyInput,
  ): Promise<AgentDto> {
    return this.svc.updateKey(u, id, keyId, b);
  }

  @Post(':id/keys/:keyId/rotate')
  rotateKey(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('keyId', new ParseUUIDPipe()) keyId: string,
    @Body(new ZodPipe(rotateKeySchema)) b: RotateKeyInput,
  ): Promise<CreatedKeyDto> {
    return this.svc.rotateKey(u, id, keyId, b);
  }

  @Get(':id/usage')
  usage(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodPipe(usageQuerySchema)) q: UsageQuery,
  ): Promise<AgentUsageDto> {
    return this.svc.usage(id, q.days);
  }

  @Get(':id/audit')
  auditLog(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodPipe(agentAuditQuerySchema)) q: AgentAuditQuery,
  ): Promise<AgentAuditPageDto> {
    return this.svc.auditLog(id, q);
  }

  @Post(':id/keys/revoke-all')
  @HttpCode(200)
  revokeAllKeys(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<RevokeAllKeysDto> {
    return this.svc.revokeAllKeys(u, id);
  }

  @Delete(':id/keys/:keyId')
  @HttpCode(204)
  revokeKey(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('keyId', new ParseUUIDPipe()) keyId: string,
  ): Promise<void> {
    return this.svc.revokeKey(u, id, keyId);
  }
}

/** GET /me: tożsamość, uprawnienia i zakres. Pierwsze wywołanie agenta po konfiguracji klucza. */
@AgentAllowed()
@Controller('me')
export class MeController {
  constructor(private readonly svc: AgentsService) {}

  @Get()
  me(@CurrentActor() actor: Actor): Promise<WhoAmIDto> {
    return this.svc.whoami(actor);
  }
}
