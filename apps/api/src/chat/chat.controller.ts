import {
  type ChatChannelDto,
  type ChatMessageDto,
  type ChatMessageListQuery,
  type ChatMessagePageDto,
  type ChatReaction,
  type ChatSource,
  type ChatUnreadDto,
  type CreateChatChannelInput,
  type CreateChatMessageInput,
  chatMessageListQuerySchema,
  chatReactionSchema,
  chatSlugSchema,
  createChatChannelSchema,
  createChatMessageSchema,
  markChatReadSchema,
  type UpdateChatChannelInput,
  type UpdateChatMessageInput,
  updateChatChannelSchema,
  updateChatMessageSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  type PipeTransform,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { type Actor, AgentAllowed, CurrentActor } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { ChatService } from './chat.service';

/** Nieprawidłowy adres kanału to po prostu kanał, którego nie ma. */
const slugPipe: PipeTransform<string, string> = {
  transform: (v) => {
    const r = chatSlugSchema.safeParse(v);
    if (!r.success) throw new NotFoundException('Nie znaleziono kanału');
    return r.data;
  },
};
const reactionPipe = new ZodPipe(chatReactionSchema);
const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

/** Skąd przyszła wiadomość: agent przez REST, aplikacja mobilna (token ap_mat_) albo przeglądarka. */
const sourceOf = (a: Actor): ChatSource => (a.kind === 'agent' ? 'api' : a.mobile ? 'mobile' : 'web');

/**
 * Czat i Tablica (ADR-028): te same endpointy dla przeglądarki, aplikacji mobilnej i agentów.
 * Uprawnienia (rola, macierz agenta „Czat”, autor, twórca kanału) sprawdza ChatService.
 */
@AgentAllowed()
@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get('channels')
  channels(@CurrentActor() a: Actor, @Query('archived') archived?: string): Promise<ChatChannelDto[]> {
    return this.chat.channels(a, archived === 'true');
  }

  @Post('channels')
  createChannel(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(createChatChannelSchema)) b: CreateChatChannelInput,
  ): Promise<ChatChannelDto> {
    return this.chat.createChannel(a, b);
  }

  @Get('channels/:slug')
  channel(@CurrentActor() a: Actor, @Param('slug', slugPipe) slug: string): Promise<ChatChannelDto> {
    return this.chat.channel(a, slug);
  }

  @Patch('channels/:slug')
  updateChannel(
    @CurrentActor() a: Actor,
    @Param('slug', slugPipe) slug: string,
    @Body(new ZodPipe(updateChatChannelSchema)) b: UpdateChatChannelInput,
  ): Promise<ChatChannelDto> {
    return this.chat.updateChannel(a, slug, b);
  }

  @Get('channels/:slug/messages')
  messages(
    @CurrentActor() a: Actor,
    @Param('slug', slugPipe) slug: string,
    @Query(new ZodPipe(chatMessageListQuerySchema)) q: ChatMessageListQuery,
  ): Promise<ChatMessagePageDto> {
    return this.chat.messages(a, slug, q);
  }

  @Post('channels/:slug/messages')
  post(
    @CurrentActor() a: Actor,
    @Param('slug', slugPipe) slug: string,
    @Body(new ZodPipe(createChatMessageSchema)) b: CreateChatMessageInput,
  ): Promise<ChatMessageDto> {
    return this.chat.create(a, slug, b, sourceOf(a));
  }

  @Get('channels/:slug/pinned')
  pinned(@CurrentActor() a: Actor, @Param('slug', slugPipe) slug: string): Promise<ChatMessageDto[]> {
    return this.chat.pinned(a, slug);
  }

  @Post('channels/:slug/read')
  @HttpCode(200)
  read(
    @CurrentActor() a: Actor,
    @Param('slug', slugPipe) slug: string,
    @Body(new ZodPipe(markChatReadSchema)) b: { messageId?: string },
  ): Promise<ChatUnreadDto> {
    return this.chat.markRead(a, slug, b.messageId);
  }

  @Get('unread')
  unread(@CurrentActor() a: Actor): Promise<ChatUnreadDto> {
    return this.chat.unread(a);
  }

  @Get('messages/:id')
  message(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<ChatMessageDto> {
    return this.chat.message(a, id);
  }

  @Get('messages/:id/replies')
  replies(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<ChatMessageDto[]> {
    return this.chat.replies(a, id);
  }

  @Patch('messages/:id')
  update(
    @CurrentActor() a: Actor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(updateChatMessageSchema)) b: UpdateChatMessageInput,
  ): Promise<ChatMessageDto> {
    return this.chat.update(a, id, b);
  }

  @Delete('messages/:id')
  @HttpCode(204)
  remove(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<void> {
    return this.chat.remove(a, id);
  }

  @Put('messages/:id/reactions/:code')
  react(
    @CurrentActor() a: Actor,
    @Param('id', uuid) id: string,
    @Param('code', reactionPipe) code: ChatReaction,
  ): Promise<ChatMessageDto> {
    return this.chat.react(a, id, code, true);
  }

  @Delete('messages/:id/reactions/:code')
  unreact(
    @CurrentActor() a: Actor,
    @Param('id', uuid) id: string,
    @Param('code', reactionPipe) code: ChatReaction,
  ): Promise<ChatMessageDto> {
    return this.chat.react(a, id, code, false);
  }

  @Put('messages/:id/pin')
  pin(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<ChatMessageDto> {
    return this.chat.pin(a, id, true);
  }

  @Delete('messages/:id/pin')
  unpin(@CurrentActor() a: Actor, @Param('id', uuid) id: string): Promise<ChatMessageDto> {
    return this.chat.pin(a, id, false);
  }
}
