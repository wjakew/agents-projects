import { Global, Module } from '@nestjs/common';
import { AgentAuthService } from './agent-auth.service';
import { AgentsController, MeController } from './agents.controller';
import { AgentsService } from './agents.service';

@Global()
@Module({
  controllers: [AgentsController, MeController],
  providers: [AgentsService, AgentAuthService],
  exports: [AgentAuthService],
})
export class AgentsModule {}
