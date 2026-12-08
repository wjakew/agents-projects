import {
  type AcceptInvitationInput,
  acceptInvitationSchema,
  type CreateInvitationInput,
  createInvitationSchema,
  type InvitationDto,
  type InvitationPreviewDto,
} from '@ap/shared';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { authLimit } from '../auth/auth.controller';
import { SESSION_COOKIE, SessionService } from '../auth/session.service';
import { type AuthUser, CurrentUser, clientMeta, Public, Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { InvitationsService } from './invitations.service';

@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly sessions: SessionService,
  ) {}

  @Roles('admin')
  @Get()
  list(): Promise<InvitationDto[]> {
    return this.invitations.list();
  }

  @Roles('admin')
  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodPipe(createInvitationSchema)) body: CreateInvitationInput,
  ): Promise<InvitationDto> {
    return this.invitations.create(actor, body);
  }

  @Roles('admin')
  @Post(':id/revoke')
  @HttpCode(204)
  revoke(@CurrentUser() actor: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.invitations.revoke(actor, id);
  }

  @Roles('admin')
  @Post(':id/resend')
  @HttpCode(200)
  resend(
    @CurrentUser() actor: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<InvitationDto> {
    return this.invitations.resend(actor, id);
  }

  @Public()
  @authLimit()
  @Get('token/:token')
  preview(@Param('token') token: string): Promise<InvitationPreviewDto> {
    return this.invitations.preview(token);
  }

  @Public()
  @authLimit()
  @Post('token/:token/accept')
  @HttpCode(201)
  async accept(
    @Param('token') token: string,
    @Body(new ZodPipe(acceptInvitationSchema)) body: AcceptInvitationInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    const s = await this.invitations.accept(token, body, clientMeta(req));
    res.cookie(SESSION_COOKIE, s.token, this.sessions.cookieOptions(s.expiresAt));
    return { ok: true };
  }
}
