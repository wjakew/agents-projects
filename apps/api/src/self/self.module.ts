import { Module } from '@nestjs/common';
import { WorkModule } from '../work/work.module';
import { ActivityService } from './activity.service';
import { AgentPermissionsController } from './agent-permissions.controller';
import { SelfController } from './self.controller';
import { SelfService } from './self.service';

@Module({
  imports: [WorkModule],
  controllers: [SelfController, AgentPermissionsController],
  providers: [SelfService, ActivityService],
  exports: [SelfService, ActivityService],
})
export class SelfModule {}
