import { Controller, Get, Global, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditService } from './audit/audit.service';
import { AuthModule } from './auth/auth.module';
import { RolesGuard, SessionGuard } from './auth/guards';
import { Public } from './common/decorators';
import { OriginMiddleware } from './common/origin.middleware';
import { ProblemFilter } from './common/problem.filter';
import { DbModule } from './db/db.module';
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
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 600 }]),
    AuthModule,
    UsersModule,
    InvitationsModule,
    WorkModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(OriginMiddleware).forRoutes('*path');
  }
}
