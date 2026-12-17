import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { WorkModule } from '../work/work.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

/** Czat i Tablica (ADR-028): kanały, posty, wątki, reakcje; REST dla UI, aplikacji mobilnej i agentów. */
@Module({
  imports: [WorkModule, AgentsModule],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
