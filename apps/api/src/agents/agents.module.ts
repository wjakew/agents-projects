import { Global, Module } from '@nestjs/common';
import { AgentAuthService } from './agent-auth.service';
import { AgentsController, MeController } from './agents.controller';
import { AgentsService } from './agents.service';
import { UsageMiddleware, UsageService } from './usage.service';

@Global()
@Module({
  controllers: [AgentsController, MeController],
  providers: [AgentsService, AgentAuthService, UsageService, UsageMiddleware],
  exports: [AgentAuthService, AgentsService, UsageService, UsageMiddleware],
})
export class AgentsModule {}
