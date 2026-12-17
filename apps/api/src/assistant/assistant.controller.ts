import {
  type AssistantAdminRunDetailDto,
  type AssistantAdminRunDto,
  type AssistantAdminUsageDto,
  type AssistantConnectionInput,
  type AssistantConversationDetailDto,
  type AssistantConversationDto,
  type AssistantModelsDto,
  type AssistantRunDto,
  type AssistantSettingsDto,
  type AssistantStartDto,
  type AssistantStatusDto,
  type AssistantTestResultDto,
  assistantAdminRunsQuerySchema,
  assistantConnectionSchema,
  assistantListQuerySchema,
  assistantUsageQuerySchema,
  type ConfirmAssistantRunInput,
  type CreateAssistantConversationInput,
  confirmAssistantRunSchema,
  createAssistantConversationSchema,
  type SendAssistantMessageInput,
  sendAssistantMessageSchema,
  type UpdateAssistantConversationInput,
  type UpdateAssistantSettingsInput,
  updateAssistantConversationSchema,
  updateAssistantSettingsSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { z } from 'zod';
import { type AuthedRequest, type AuthUser, CurrentUser, RequireDpop, Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AssistantService } from './assistant.service';
import { AssistantAdminService } from './assistant-admin.service';
import { runDto } from './assistant-dto';
import { AssistantSettingsService } from './assistant-settings.service';
import { AssistantStreamService, type IndexedRunEvent } from './assistant-stream.service';

const HEARTBEAT_MS = 20_000;
const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

/**
 * Zakładka Agent (ADR-029): rozmowy z Agentem AI w imieniu zalogowanej osoby. Dla przeglądarki
 * i aplikacji mobilnej; agenci z kluczem API nie mają dostępu (403).
 */
@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly svc: AssistantService,
    private readonly stream: AssistantStreamService,
  ) {}

  @Get()
  status(@CurrentUser() u: AuthUser): Promise<AssistantStatusDto> {
    return this.svc.status(u);
  }

  @Get('conversations')
  list(
    @CurrentUser() u: AuthUser,
    @Query(new ZodPipe(assistantListQuerySchema)) q: z.output<typeof assistantListQuerySchema>,
  ): Promise<AssistantConversationDto[]> {
    return this.svc.list(u, q);
  }

  /** Nowa rozmowa z pierwszą wiadomością; odpowiedź przychodzi strumieniem przebiegu. */
  @Post('conversations')
  @HttpCode(202)
  create(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(createAssistantConversationSchema)) b: CreateAssistantConversationInput,
  ): Promise<AssistantStartDto> {
    return this.svc.create(u, b);
  }

  @Get('conversations/:id')
  detail(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string): Promise<AssistantConversationDetailDto> {
    return this.svc.detail(u, id);
  }

  @Patch('conversations/:id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(updateAssistantConversationSchema)) b: UpdateAssistantConversationInput,
  ): Promise<AssistantConversationDto> {
    return this.svc.update(u, id, b);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string): Promise<void> {
    return this.svc.remove(u, id);
  }

  @Post('conversations/:id/messages')
  @HttpCode(202)
  send(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(sendAssistantMessageSchema)) b: SendAssistantMessageInput,
  ): Promise<AssistantStartDto> {
    return this.svc.send(u, id, b);
  }

  @Get('runs/:id')
  run(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string): Promise<AssistantRunDto> {
    return this.svc.run(u, id);
  }

  @Post('runs/:id/confirm')
  @HttpCode(200)
  confirm(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(confirmAssistantRunSchema)) b: ConfirmAssistantRunInput,
  ): Promise<AssistantRunDto> {
    return this.svc.confirm(u, id, b);
  }

  @Post('runs/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string): Promise<AssistantRunDto> {
    return this.svc.cancel(u, id);
  }

  /**
   * Postęp przebiegu (SSE): text.delta, tool.started, tool.finished, confirm.required, run.finished.
   * Każde zdarzenie ma id (numer kolejny); po zerwaniu Last-Event-ID wznawia od następnego.
   */
  @Get('runs/:id/stream')
  @RequireDpop()
  @SkipThrottle({ default: true })
  async streamRun(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const run = await this.svc.runForStream(u, id);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let next = 0;
    let closed = false;
    const header = Number(req.get('last-event-id') ?? req.query.after);
    const hasHeader = Number.isInteger(header) && header >= 0;
    if (hasHeader) next = header + 1;
    const close = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      res.end();
    };
    const send = (x: IndexedRunEvent) => {
      if (closed || x.i < next) return;
      next = x.i + 1;
      res.write(`id: ${x.i}\nevent: ${x.e.type}\ndata: ${JSON.stringify(x.e)}\n\n`);
      if (x.e.type === 'run.finished') close();
    };
    const buffered: IndexedRunEvent[] = [];
    let replaying = true;
    const unsubscribe = await this.stream.subscribe(id, (x) => (replaying ? buffered.push(x) : send(x)));
    req.on('close', close);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    let past = await this.stream.replay(id, next);
    // Bez Last-Event-ID pokazujemy tylko ostatni odcinek przebiegu: po potwierdzeniu zdarzenia sprzed pauzy
    // (pauza kończy się run.finished) już były. W toku: od ostatniej pauzy; zakończony: od przedostatniej.
    if (!hasHeader) {
      const pauses = past.flatMap((x, k) => (x.e.type === 'run.finished' ? [k] : []));
      const active = ['queued', 'running'].includes(run.status);
      const cut = active ? pauses.at(-1) : pauses.length > 1 ? pauses.at(-2) : undefined;
      if (cut !== undefined) {
        next = past[cut]!.i + 1;
        past = past.slice(cut + 1);
      }
    }
    replaying = false;
    for (const x of [...past, ...buffered].sort((a, b) => a.i - b.i)) send(x);
    if (closed) return;
    // Przebieg już zakończony, a zdarzenia wygasły w Redisie: stan z bazy.
    if (!past.length && !['queued', 'running'].includes(run.status)) {
      const fresh = await this.svc.runForStream(u, id);
      res.write(
        `event: run.finished\ndata: ${JSON.stringify({ type: 'run.finished', run: runDto(fresh), message: null })}\n\n`,
      );
      close();
    }
  }
}

/** Administracja → Agent AI. Tylko administrator; agent z kluczem dostaje 403. */
@Roles('admin')
@Controller('admin/assistant')
export class AssistantAdminController {
  constructor(
    private readonly settings: AssistantSettingsService,
    private readonly admin: AssistantAdminService,
  ) {}

  @Get('settings')
  getSettings(): Promise<AssistantSettingsDto> {
    return this.settings.get();
  }

  /** Klucz dostawcy jest szyfrowany w bazie i nigdy nie wraca w odpowiedzi (tylko końcówka). */
  @Put('settings')
  updateSettings(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(updateAssistantSettingsSchema)) b: UpdateAssistantSettingsInput,
  ): Promise<AssistantSettingsDto> {
    return this.settings.update(u, b);
  }

  /** Test połączenia: zapisane ustawienia albo dane z formularza przed zapisem. */
  @Post('test')
  @HttpCode(200)
  test(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(assistantConnectionSchema.partial())) b: Partial<AssistantConnectionInput>,
  ): Promise<AssistantTestResultDto> {
    return this.admin.test(u, b.provider && b.model ? (b as AssistantConnectionInput) : undefined);
  }

  @Post('models')
  @HttpCode(200)
  models(
    @Body(new ZodPipe(assistantConnectionSchema.partial())) b: Partial<AssistantConnectionInput>,
  ): Promise<AssistantModelsDto> {
    return this.admin.models(b.provider ? ({ model: 'x', ...b } as AssistantConnectionInput) : undefined);
  }

  @Get('usage')
  usage(
    @Query(new ZodPipe(assistantUsageQuerySchema)) q: z.output<typeof assistantUsageQuerySchema>,
  ): Promise<AssistantAdminUsageDto> {
    return this.admin.usage(q.days);
  }

  @Get('runs')
  runs(
    @Query(new ZodPipe(assistantAdminRunsQuerySchema)) q: z.output<typeof assistantAdminRunsQuerySchema>,
  ): Promise<AssistantAdminRunDto[]> {
    return this.admin.runs(q);
  }

  @Get('runs/:id')
  runDetail(@Param('id', uuid) id: string): Promise<AssistantAdminRunDetailDto> {
    return this.admin.run(id);
  }
}
