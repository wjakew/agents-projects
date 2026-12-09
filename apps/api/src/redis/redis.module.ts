import { Global, Module } from '@nestjs/common';
import { QueuesService } from './queues.service';
import { RedisService } from './redis.service';

@Global()
@Module({ providers: [RedisService, QueuesService], exports: [RedisService, QueuesService] })
export class RedisModule {}
