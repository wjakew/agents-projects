import { Controller, Get, Global, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AgentsModule } from './agents/agents.module';
import { AuditService } from './audit/audit.service';
import { AuthModule } from './auth/auth.module';
import { AuthGuard, RolesGuard } from './auth/guards';
import { Public } from './common/decorators';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';
import { OriginMiddleware } from './common/origin.middleware';
import { ProblemFilter } from './common/problem.filter';
import { throttlerOptions } from './common/throttle';
import { DbModule } from './db/db.module';
import { DocsController } from './docs/docs.controller';
import { InvitationsModule } from './invitations/invitations.module';
import { MailService } from './mail/mail.service';
import { UsersModule } from './users/users.module';
import { WorkModule } from './work/work.module';

@Controller('health')
class HealthController {
  @Public()
  @Get()
  health() {
    return { status: 'ok' };
  }
}

@Global()
@Module({ providers: [AuditService, MailService], exports: [AuditService, MailService] })
class CommonModule {}

@Module({
  imports: [
    DbModule,
    CommonModule,
    ThrottlerModule.forRootAsync({ useFactory: throttlerOptions }),
    AuthModule,
    AgentsModule,
    UsersModule,
    InvitationsModule,
    WorkModule,
  ],
  controllers: [HealthController, DocsController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(OriginMiddleware).forRoutes('*path');
  }
}
