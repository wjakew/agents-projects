import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { ChatModule } from '../chat/chat.module';
import { CollabModule } from '../collab/collab.module';
import { McpModule } from '../mcp/mcp.module';
import { WorkModule } from '../work/work.module';
import { AssistantAdminController, AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { AssistantAdminService } from './assistant-admin.service';
import { AssistantRunnerService } from './assistant-runner.service';
import { AssistantSettingsService } from './assistant-settings.service';
import { AssistantStreamService } from './assistant-stream.service';

/**
 * Agent AI (ADR-029): wbudowany asystent z dostawcą modelu wybieranym przez administratora. Rozmowy
 * w zakładce Agent, odpowiedzi na @wzmianki, panel administracyjny; przebiegi wykonuje worker.
 */
@Module({
  imports: [WorkModule, CollabModule, ChatModule, McpModule, AgentsModule],
  controllers: [AssistantController, AssistantAdminController],
  providers: [
    AssistantService,
    AssistantAdminService,
    AssistantSettingsService,
    AssistantStreamService,
    AssistantRunnerService,
  ],
  exports: [AssistantSettingsService, AssistantRunnerService],
})
export class AssistantModule {}
