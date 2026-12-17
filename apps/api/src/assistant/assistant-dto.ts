import { assistantConversations, assistantMessages, assistantRuns } from '@ap/db';
import type {
  AssistantBlock,
  AssistantContextType,
  AssistantConversationDto,
  AssistantMessageDto,
  AssistantRunDto,
  AssistantRunStatus,
} from '@ap/shared';
import { iso, isoOrNull } from '../work/common';
import { microToUsd } from './assistant-settings.service';

export type RunRow = typeof assistantRuns.$inferSelect;
export type MessageRow = typeof assistantMessages.$inferSelect;
export type ConversationRow = typeof assistantConversations.$inferSelect;

export function runDto(r: RunRow): AssistantRunDto {
  return {
    id: r.id,
    trigger: r.trigger as 'chat' | 'mention',
    status: r.status,
    conversationId: r.conversationId,
    model: r.model,
    steps: r.steps,
    writes: r.writes,
    usage: {
      inputTokens: r.inputTokens,
      cachedTokens: r.cachedTokens,
      outputTokens: r.outputTokens,
      costUsd: microToUsd(r.costMicro),
    },
    latencyMs: r.latencyMs,
    error: r.error,
    createdAt: iso(r.createdAt),
    finishedAt: isoOrNull(r.finishedAt),
  };
}

export function messageDto(m: MessageRow): AssistantMessageDto {
  return {
    id: m.id,
    role: m.role as 'user' | 'assistant',
    runId: m.runId,
    content: m.content as AssistantBlock[],
    createdAt: iso(m.createdAt),
  };
}

export function conversationDto(
  c: ConversationRow,
  lastRunStatus: AssistantRunStatus | null,
): AssistantConversationDto {
  return {
    id: c.id,
    title: c.title,
    context:
      c.contextType && c.contextKey
        ? { type: c.contextType as AssistantContextType, key: c.contextKey }
        : null,
    source: c.source,
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
    archived: !!c.archivedAt,
    lastRunStatus,
  };
}

/** Tekst wiadomości (bloki tekstowe) do odbudowy historii i podglądu. */
export function blocksText(blocks: unknown[]): string {
  return (blocks as AssistantBlock[])
    .filter((b): b is Extract<AssistantBlock, { type: 'text' }> => b?.type === 'text')
    .map((b) => b.text)
    .join('\n\n');
}
