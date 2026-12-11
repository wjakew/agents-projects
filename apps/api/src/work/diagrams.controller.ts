import {
  type CreateDiagramInput,
  createDiagramSchema,
  type DiagramDto,
  type DiagramGetQuery,
  type DiagramLayoutInput,
  type DiagramListItemDto,
  type DiagramListQuery,
  type DiagramOpsInput,
  type DiagramPreviewDto,
  type DiagramWriteDto,
  diagramGetQuerySchema,
  diagramLayoutSchema,
  diagramListQuerySchema,
  diagramOpsSchema,
  type PreviewDiagramInput,
  type PutDiagramDocInput,
  previewDiagramSchema,
  putDiagramDocSchema,
  type RevisionDto,
  type UpdateDiagramInput,
  updateDiagramSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { type Actor, AgentAllowed, CurrentActor } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { DIAGRAM_KEY, KeyPipe } from './common';
import { DiagramsService } from './diagrams.service';
import type { Maybe } from './drafts.service';

const diagramKey = new KeyPipe(DIAGRAM_KEY);
const revId = new ParseIntPipe({ errorHttpStatusCode: 404 });

@AgentAllowed()
@Controller('diagrams')
export class DiagramsController {
  constructor(private readonly svc: DiagramsService) {}

  @Get()
  list(
    @CurrentActor() u: Actor,
    @Query(new ZodPipe(diagramListQuerySchema)) q: DiagramListQuery,
  ): Promise<DiagramListItemDto[]> {
    return this.svc.list(u, q);
  }

  @Post()
  create(
    @CurrentActor() u: Actor,
    @Body(new ZodPipe(createDiagramSchema)) b: CreateDiagramInput,
  ): Promise<Maybe<DiagramWriteDto>> {
    return this.svc.create(u, b);
  }

  /** Podgląd bez zapisu: układ automatyczny i SVG dla kodu Mermaid albo dokumentu. */
  @Post('preview')
  @HttpCode(200)
  preview(
    @CurrentActor() u: Actor,
    @Body(new ZodPipe(previewDiagramSchema)) b: PreviewDiagramInput,
  ): Promise<DiagramPreviewDto> {
    return this.svc.preview(u, b);
  }

  /** JSON (domyślnie), Mermaid jako text/plain albo SVG do podglądu. */
  @Get(':key')
  async get(
    @CurrentActor() u: Actor,
    @Param('key', diagramKey) key: string,
    @Query(new ZodPipe(diagramGetQuerySchema)) q: DiagramGetQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DiagramDto | string> {
    if (q.format === 'json') return this.svc.get(u, key);
    const body = await this.svc.render(u, key, q.format, q.theme);
    if (q.format === 'svg') {
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    } else res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-cache');
    return body;
  }

  @Patch(':key')
  update(
    @CurrentActor() u: Actor,
    @Param('key', diagramKey) key: string,
    @Body(new ZodPipe(updateDiagramSchema)) b: UpdateDiagramInput,
  ): Promise<Maybe<DiagramDto>> {
    return this.svc.update(u, key, b);
  }

  @Put(':key/doc')
  putDoc(
    @CurrentActor() u: Actor,
    @Param('key', diagramKey) key: string,
    @Body(new ZodPipe(putDiagramDocSchema)) b: PutDiagramDocInput,
  ): Promise<Maybe<DiagramWriteDto>> {
    return this.svc.putDoc(u, key, b);
  }

  @Post(':key/ops')
  @HttpCode(200)
  ops(
    @CurrentActor() u: Actor,
    @Param('key', diagramKey) key: string,
    @Body(new ZodPipe(diagramOpsSchema)) b: DiagramOpsInput,
  ): Promise<Maybe<DiagramWriteDto>> {
    return this.svc.ops(u, key, b);
  }

  @Post(':key/layout')
  @HttpCode(200)
  layout(
    @CurrentActor() u: Actor,
    @Param('key', diagramKey) key: string,
    @Body(new ZodPipe(diagramLayoutSchema)) b: DiagramLayoutInput,
  ): Promise<Maybe<DiagramWriteDto>> {
    return this.svc.relayout(u, key, b);
  }

  @Delete(':key')
  @HttpCode(204)
  remove(@CurrentActor() u: Actor, @Param('key', diagramKey) key: string): Promise<Maybe<void>> {
    return this.svc.remove(u, key);
  }

  @Get(':key/revisions')
  revisions(@CurrentActor() u: Actor, @Param('key', diagramKey) key: string): Promise<RevisionDto[]> {
    return this.svc.revisionList(u, key);
  }

  @Post(':key/revisions/:id/restore')
  @HttpCode(200)
  restore(
    @CurrentActor() u: Actor,
    @Param('key', diagramKey) key: string,
    @Param('id', revId) id: number,
  ): Promise<Maybe<DiagramWriteDto>> {
    return this.svc.restoreRevision(u, key, id);
  }
}
