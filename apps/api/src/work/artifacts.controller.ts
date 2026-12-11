import {
  ARTIFACT_KEY,
  type ArtifactDto,
  type ArtifactGetQuery,
  type ArtifactListItemDto,
  type ArtifactListQuery,
  type ArtifactRawQuery,
  artifactGetQuerySchema,
  artifactListQuerySchema,
  artifactRawQuerySchema,
  type CreateArtifactInput,
  createArtifactSchema,
  slugify,
  type UpdateArtifactInput,
  updateArtifactSchema,
} from '@ap/shared';
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type Actor, AgentAllowed, CurrentActor } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { ArtifactsService } from './artifacts.service';
import { KeyPipe } from './common';

const artifactKey = new KeyPipe(ARTIFACT_KEY);

/**
 * Piaskownica dla HTML artefaktu (ADR-019). sandbox bez allow-same-origin: skrypty działają
 * w nieprzezroczystym originie (bez ciasteczek i dostępu do API), connect-src 'none' blokuje
 * wysyłanie danych, img-src tylko data:/blob: blokuje piksele śledzące. Osadzać może tylko aplikacja.
 */
export const ARTIFACT_CSP = [
  'sandbox allow-scripts allow-modals',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

@AgentAllowed()
@Controller('artifacts')
export class ArtifactsController {
  constructor(private readonly svc: ArtifactsService) {}

  @Get()
  list(
    @CurrentActor() u: Actor,
    @Query(new ZodPipe(artifactListQuerySchema)) q: ArtifactListQuery,
  ): Promise<ArtifactListItemDto[]> {
    return this.svc.list(u, q);
  }

  @Post()
  create(
    @CurrentActor() u: Actor,
    @Body(new ZodPipe(createArtifactSchema)) b: CreateArtifactInput,
  ): Promise<ArtifactDto> {
    return this.svc.create(u, b);
  }

  @Get(':key')
  get(
    @CurrentActor() u: Actor,
    @Param('key', artifactKey) key: string,
    @Query(new ZodPipe(artifactGetQuerySchema)) q: ArtifactGetQuery,
  ): Promise<ArtifactDto> {
    return this.svc.get(u, key, q);
  }

  /** Sam HTML (w piaskownicy CSP); ?download=1 jako plik do pobrania. */
  @Get(':key/raw')
  async raw(
    @CurrentActor() u: Actor,
    @Param('key', artifactKey) key: string,
    @Query(new ZodPipe(artifactRawQuerySchema)) q: ArtifactRawQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const r = await this.svc.html(u, key, q.version);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', ARTIFACT_CSP);
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, no-cache');
    if (q.download)
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${key}-${slugify(r.title)}-v${r.version}.html"`,
      );
    return r.html;
  }

  @Patch(':key')
  update(
    @CurrentActor() u: Actor,
    @Param('key', artifactKey) key: string,
    @Body(new ZodPipe(updateArtifactSchema)) b: UpdateArtifactInput,
  ): Promise<ArtifactDto> {
    return this.svc.update(u, key, b);
  }

  @Delete(':key')
  @HttpCode(204)
  remove(@CurrentActor() u: Actor, @Param('key', artifactKey) key: string): Promise<void> {
    return this.svc.remove(u, key);
  }
}
