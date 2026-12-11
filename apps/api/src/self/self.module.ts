import { Module } from '@nestjs/common';
import { AgentPermissionsController } from './agent-permissions.controller';
import { SelfController } from './self.controller';
import { SelfService } from './self.service';

@Module({
  controllers: [SelfController, AgentPermissionsController],
  providers: [SelfService],
  exports: [SelfService],
})
export class SelfModule {}
