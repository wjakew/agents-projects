import { type EventListQuery, type EventPageDto, eventListQuerySchema } from '@ap/shared';
import { Controller, Get, Query } from '@nestjs/common';
import { type Actor, AgentAllowed, CurrentActor } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { EventsService } from './events.service';

@AgentAllowed()
@Controller('events')
export class EventsController {
  constructor(private readonly svc: EventsService) {}

  /**
   * ?after=<seq> zwraca zmiany od kursora (od najstarszej), bez kursora najnowsze zdarzenia.
   * nextCursor z odpowiedzi podaj jako ?after= w kolejnym wywołaniu.
   */
  @Get()
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(eventListQuerySchema)) q: EventListQuery,
  ): Promise<EventPageDto> {
    return this.svc.list(actor, q);
  }
}
