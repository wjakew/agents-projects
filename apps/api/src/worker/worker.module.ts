import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { WorkModule } from '../work/work.module';
import { DeliveryProcessor } from './delivery.processor';
import { DispatcherService } from './dispatcher.service';
import { MaintenanceService } from './maintenance.service';
import { WorkerService } from './worker.service';

@Module({
  imports: [AgentsModule, RealtimeModule, WorkModule],
  providers: [DispatcherService, DeliveryProcessor, MaintenanceService, WorkerService],
  exports: [WorkerService, DispatcherService, MaintenanceService],
})
export class WorkerModule {}
