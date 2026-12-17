import {
  Controller,
  Get,
  Global,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  ServiceUnavailableException,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { SkipThrottle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AgentsModule } from './agents/agents.module';
import { UsageMiddleware } from './agents/usage.service';
import { AssistantModule } from './assistant/assistant.module';
import { AuditService } from './audit/audit.service';
import { AuthModule } from './auth/auth.module';
import { AuthGuard, RolesGuard } from './auth/guards';
import { ChatModule } from './chat/chat.module';
import { CollabModule } from './collab/collab.module';
import { Public } from './common/decorators';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';
import { OriginMiddleware } from './common/origin.middleware';
import { ProblemFilter } from './common/problem.filter';
import { ProposedInterceptor } from './common/proposed.interceptor';
import { RequestContextMiddleware } from './common/request-context';
import { throttlerOptions } from './common/throttle';
import { type AppConfig, CONFIG } from './config';
import { DashboardModule } from './dashboard/dashboard.module';
import { DbModule } from './db/db.module';
import { DocsController } from './docs/docs.controller';
import { InvitationsModule } from './invitations/invitations.module';
import { MailModule } from './mail/mail.module';
import { McpModule } from './mcp/mcp.module';
import { MobileModule } from './mobile/mobile.module';
import { OnboardingModule } from './onboarding/onboarding';
import { RealtimeModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';
import { RedisService } from './redis/redis.service';
import { SelfModule } from './self/self.module';
import { SelfService } from './self/self.service';
import { APP_VERSION } from './telemetry';
import { UsersModule } from './users/users.module';
import { WorkModule } from './work/work.module';
import { WorkerModule } from './worker/worker.module';

@Controller('health')
class HealthController {
  constructor(private readonly self: SelfService) {}

  /** Proces żyje (healthcheck kontenera). */
  @Public()
  @SkipThrottle()
  @Get()
  health() {
    return { status: 'ok', version: APP_VERSION };
  }

  /** Gotowość do ruchu: baza i Redis odpowiadają (monitoring, load balancer). */
  @Public()
  @SkipThrottle()
  @Get('ready')
  async ready() {
    const checks = await this.self.checks();
    if (!checks.database || !checks.redis)
      throw new ServiceUnavailableException({ detail: 'Usługa nie jest gotowa', checks });
    return { status: 'ok', version: APP_VERSION, checks };
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
class CommonModule {}

@Module({
  imports: [
    DbModule,
    CommonModule,
    RedisModule,
    MailModule,
    RealtimeModule,
    ThrottlerModule.forRootAsync({
      inject: [CONFIG, RedisService],
      useFactory: (cfg: AppConfig, redis: RedisService) => throttlerOptions(cfg, redis),
    }),
    AuthModule,
    AgentsModule,
    UsersModule,
    InvitationsModule,
    OnboardingModule,
    WorkModule,
    McpModule,
    CollabModule,
    ChatModule,
    AssistantModule,
    DashboardModule,
    SelfModule,
    MobileModule,
    WorkerModule,
  ],
  controllers: [HealthController, DocsController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Kolejność ma znaczenie: ProposedInterceptor jest zewnętrzny wobec idempotencji.
    { provide: APP_INTERCEPTOR, useClass: ProposedInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware, OriginMiddleware, UsageMiddleware).forRoutes('*path');
  }
}
