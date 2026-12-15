import {
  type EventHeatmapDto,
  type EventHeatmapQuery,
  type EventListQuery,
  type EventPageDto,
  eventHeatmapQuerySchema,
  eventListQuerySchema,
} from '@ap/shared';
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

  /** Liczba zmian w każdym dniu ostatnich tygodni (mapa aktywności na pulpicie i w projekcie). */
  @Get('heatmap')
  heatmap(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(eventHeatmapQuerySchema)) q: EventHeatmapQuery,
  ): Promise<EventHeatmapDto> {
    return this.svc.heatmap(actor, q);
  }
}
