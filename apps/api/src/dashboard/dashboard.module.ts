import type { DashboardDto } from '@ap/shared';
import { Controller, Get, Module } from '@nestjs/common';
import { type AuthUser, CurrentUser } from '../common/decorators';
import { WorkModule } from '../work/work.module';
import { DashboardService } from './dashboard.service';

/** GET /dashboard: pulpit „Mój dzień” po zalogowaniu. Tylko dla ludzi (agenci dostają 403). */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}

  @Get()
  get(@CurrentUser() user: AuthUser): Promise<DashboardDto> {
    return this.svc.get(user);
  }
}

@Module({
  imports: [WorkModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
