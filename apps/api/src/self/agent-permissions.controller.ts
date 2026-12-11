import { type PermissionCheckQuery, type PermissionsReportDto, permissionCheckQuerySchema } from '@ap/shared';
import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { AgentAuthService } from '../agents/agent-auth.service';
import { Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { SelfService } from './self.service';

/** Podgląd dla administratora: to samo co GET /me/permissions, widziane oczami wybranego agenta. */
@Roles('admin')
@Controller('agents')
export class AgentPermissionsController {
  constructor(
    private readonly svc: SelfService,
    private readonly auth: AgentAuthService,
  ) {}

  @Get(':id/permissions')
  async permissions(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodPipe(permissionCheckQuerySchema)) q: PermissionCheckQuery,
  ): Promise<PermissionsReportDto> {
    const agent = await this.auth.loadAgent(id, { includeSuspended: true });
    if (!agent) throw new NotFoundException('Nie znaleziono agenta');
    return this.svc.permissions(agent, q);
  }
}
