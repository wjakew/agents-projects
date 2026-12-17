import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { CollabModule } from '../collab/collab.module';
import { SelfModule } from '../self/self.module';
import { WorkModule } from '../work/work.module';
import { McpController } from './mcp.controller';
import { McpDepsService } from './mcp-deps.service';

@Module({
  imports: [WorkModule, CollabModule, SelfModule, ChatModule],
  controllers: [McpController],
  providers: [McpDepsService],
  exports: [McpDepsService],
})
export class McpModule {}
