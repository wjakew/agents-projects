import { assistantConversations, assistantMessages, assistantRuns, type Db, type DbOrTx } from '@ap/db';
import {
  type AssistantBlock,
  type AssistantContext,
  type AssistantConversationDetailDto,
  type AssistantConversationDto,
  type AssistantMessageDto,
  type AssistantProvider,
  type AssistantRunDto,
  type AssistantRunStatus,
  type AssistantStartDto,
  type AssistantStatusDto,
  type ConfirmAssistantRunInput,
  type CreateAssistantConversationInput,
  isRunActive,
  type SendAssistantMessageInput,
  type UpdateAssistantConversationInput,
} from '@ap/shared';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, ilike, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { ArtifactsService } from '../work/artifacts.service';
import { DiagramsService } from '../work/diagrams.service';
import { NotesService } from '../work/notes.service';
import { ProjectsService } from '../work/projects.service';
import { TasksService } from '../work/tasks.service';
import { type ConversationRow, conversationDto, messageDto, type RunRow, runDto } from './assistant-dto';
import { ASSISTANT_CHANNEL, enqueueAssistantRun } from './assistant-queue';
import { type AssistantSettingsRow, AssistantSettingsService } from './assistant-settings.service';

const TITLE_MAX = 60;

/** Tytuł rozmowy z pierwszej wiadomości: pierwsza linia, bez markdown, najwyżej 60 znaków. */
export function titleFrom(message: string): string {
  const line = message.split('\n').find((l) => l.trim()) ?? message;
  const clean = line.replace(/[#*_`>]/g, '').trim();
  return clean.length > TITLE_MAX ? `${clean.slice(0, TITLE_MAX - 1).trimEnd()}…` : clean || 'Nowa rozmowa';
}

const dayStart = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

interface PendingConfirm {
  kind: 'confirm';
  confirms: { callId: string; status: 'pending' | 'approved' | 'rejected' }[];
  blocks: AssistantBlock[];
}

/**
 * Zakładka Agent (ADR-029): rozmowy osoby z Agentem AI. Każda wiadomość to przebieg w kolejce,
 * który wykonuje worker; postęp idzie strumieniem SSE. Rozmowy są prywatne: widzi je tylko właściciel.
 */
@Injectable()
export class AssistantService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: AssistantSettingsService,
    private readonly audit: AuditService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly diagrams: DiagramsService,
    private readonly artifacts: ArtifactsService,
  ) {}

  private async usedToday(userId: string, tx: DbOrTx = this.db): Promise<number> {
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(assistantRuns)
      .where(
        and(
          eq(assistantRuns.requestedBy, userId),
          gte(assistantRuns.createdAt, dayStart()),
          ne(assistantRuns.status, 'cancelled'),
        ),
      );
    return n?.n ?? 0;
  }

  async status(user: AuthUser): Promise<AssistantStatusDto> {
    const s = await this.settings.cached();
    const principalId = await this.settings.principalId();
    const reason = await this.unavailable(user, s, principalId);
    return {
      enabled: s.enabled && !!principalId,
      available: !reason,
      reason,
      name: s.displayName,
      principalId,
      provider: s.provider as AssistantProvider,
      model: s.model,
      readOnly: user.role === 'viewer',
      mentionsEnabled: s.mentionsEnabled,
      limit: { daily: s.dailyRequestsPerUser, usedToday: await this.usedToday(user.id) },
    };
  }

  private async unavailable(
    user: AuthUser,
    s: AssistantSettingsRow,
    principalId: string | null,
  ): Promise<string | null> {
    if (!s.enabled || !principalId)
      return 'Agent AI nie jest włączony: administrator konfiguruje go w Administracja → Agent AI';
    if (!s.allowedRoles.includes(user.role)) return 'Twoja rola nie ma dostępu do Agenta AI';
    if (s.monthlyBudgetCents > 0 && (await this.settings.monthCostMicro()) >= s.monthlyBudgetCents * 10_000)
      return 'Wyczerpany miesięczny budżet Agenta AI';
    return null;
  }

  /** Czy osoba może wysłać wiadomość teraz (włączony, rola, budżet, limit dzienny). */
  private async assertCanSend(user: AuthUser) {
    const s = await this.settings.cached();
    const reason = await this.unavailable(user, s, await this.settings.principalId());
    if (reason) throw new ForbiddenException(reason);
    if (s.dailyRequestsPerUser > 0 && (await this.usedToday(user.id)) >= s.dailyRequestsPerUser)
      throw new HttpException(
        `Wykorzystano dzienny limit ${s.dailyRequestsPerUser} zapytań do Agenta AI. Spróbuj jutro.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  /** Obiekt kontekstu musi istnieć i być widoczny dla osoby (klucz w kanonicznej postaci). */
  private async resolveContext(user: AuthUser, c: AssistantContext): Promise<AssistantContext> {
    const key = c.key.toUpperCase();
    if (c.type === 'project') return { type: c.type, key: (await this.projects.get(user, key)).key };
    if (c.type === 'task') return { type: c.type, key: (await this.tasks.get(user, key)).key };
    if (c.type === 'note') return { type: c.type, key: (await this.notes.get(user, key)).key };
    if (c.type === 'diagram') return { type: c.type, key: (await this.diagrams.get(user, key)).key };
    return { type: c.type, key: (await this.artifacts.get(user, key)).key };
  }

  private async own(user: AuthUser, id: string, tx: DbOrTx = this.db): Promise<ConversationRow> {
    const [c] = await tx
      .select()
      .from(assistantConversations)
      .where(and(eq(assistantConversations.id, id), eq(assistantConversations.ownerId, user.id)));
    if (!c) throw new NotFoundException('Nie znaleziono rozmowy');
    return c;
  }

  private async lastStatuses(ids: string[]): Promise<Map<string, AssistantRunStatus>> {
    if (!ids.length) return new Map();
    const rows = await this.db
      .selectDistinctOn([assistantRuns.conversationId], {
        conversationId: assistantRuns.conversationId,
        status: assistantRuns.status,
      })
      .from(assistantRuns)
      .where(inArray(assistantRuns.conversationId, ids))
      .orderBy(assistantRuns.conversationId, desc(assistantRuns.createdAt));
    return new Map(rows.map((r) => [r.conversationId!, r.status]));
  }

  async list(
    user: AuthUser,
    q: { before?: string; limit: number; q?: string },
  ): Promise<AssistantConversationDto[]> {
    const rows = await this.db
      .select()
      .from(assistantConversations)
      .where(
        and(
          eq(assistantConversations.ownerId, user.id),
          isNull(assistantConversations.archivedAt),
          q.before ? lt(assistantConversations.id, q.before) : undefined,
          q.q
            ? ilike(assistantConversations.title, `%${q.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`)
            : undefined,
        ),
      )
      .orderBy(desc(assistantConversations.updatedAt))
      .limit(q.limit);
    const st = await this.lastStatuses(rows.map((r) => r.id));
    return rows.map((r) => conversationDto(r, st.get(r.id) ?? null));
  }

  async detail(user: AuthUser, id: string): Promise<AssistantConversationDetailDto> {
    const c = await this.own(user, id);
    const msgs = await this.db
      .select()
      .from(assistantMessages)
      .where(eq(assistantMessages.conversationId, id))
      .orderBy(assistantMessages.id);
    const [last] = await this.db
      .select()
      .from(assistantRuns)
      .where(eq(assistantRuns.conversationId, id))
      .orderBy(desc(assistantRuns.createdAt))
      .limit(1);
    const activeRun =
      last && (isRunActive(last.status) || last.status === 'awaiting_confirmation') ? runDto(last) : null;
    return { ...conversationDto(c, last?.status ?? null), messages: msgs.map(messageDto), activeRun };
  }

  /** Wiadomość osoby i przebieg w kolejce: jedna transakcja ze zdarzeniem (outbox). */
  private async post(
    tx: DbOrTx,
    user: AuthUser,
    conv: ConversationRow,
    text: string,
  ): Promise<{ message: AssistantMessageDto; run: AssistantRunDto }> {
    const [m] = await tx
      .insert(assistantMessages)
      .values({ conversationId: conv.id, role: 'user', content: [{ type: 'text', text }] })
      .returning();
    const runId = await enqueueAssistantRun(tx, {
      trigger: 'chat',
      conversationId: conv.id,
      requestedBy: user.id,
    });
    await tx.update(assistantMessages).set({ runId }).where(eq(assistantMessages.id, m!.id));
    await tx
      .update(assistantConversations)
      .set({ updatedAt: new Date() })
      .where(eq(assistantConversations.id, conv.id));
    await this.audit.record(tx, {
      type: 'assistant.message.sent',
      actorId: user.id,
      objectType: 'assistant_conversation',
      objectId: conv.id,
      data: { runId, source: conv.source },
    });
    const [run] = await tx.select().from(assistantRuns).where(eq(assistantRuns.id, runId));
    return { message: messageDto({ ...m!, runId }), run: runDto(run!) };
  }

  async create(user: AuthUser, input: CreateAssistantConversationInput): Promise<AssistantStartDto> {
    await this.assertCanSend(user);
    const context = input.context ? await this.resolveContext(user, input.context) : null;
    return this.db.transaction(async (tx) => {
      const [conv] = await tx
        .insert(assistantConversations)
        .values({
          ownerId: user.id,
          title: titleFrom(input.message),
          contextType: context?.type ?? null,
          contextKey: context?.key ?? null,
          source: user.mobile ? 'mobile' : 'web',
        })
        .returning();
      await this.audit.record(tx, {
        type: 'assistant.conversation.created',
        actorId: user.id,
        objectType: 'assistant_conversation',
        objectId: conv!.id,
        data: { context, source: conv!.source },
      });
      const { message, run } = await this.post(tx, user, conv!, input.message);
      return { conversation: conversationDto(conv!, run.status), message, run };
    });
  }

  async send(user: AuthUser, id: string, input: SendAssistantMessageInput): Promise<AssistantStartDto> {
    await this.assertCanSend(user);
    return this.db.transaction(async (tx) => {
      // Blokada rozmowy: dwie wiadomości naraz nie uruchomią dwóch przebiegów.
      await tx.execute(sql`select 1 from ${assistantConversations} where id = ${id} for update`);
      const conv = await this.own(user, id, tx);
      if (conv.archivedAt) throw new ConflictException('Rozmowa jest zarchiwizowana');
      const [busy] = await tx
        .select({ id: assistantRuns.id })
        .from(assistantRuns)
        .where(
          and(
            eq(assistantRuns.conversationId, id),
            inArray(assistantRuns.status, ['queued', 'running', 'awaiting_confirmation']),
          ),
        )
        .limit(1);
      if (busy)
        throw new ConflictException(
          'Agent AI jeszcze pracuje nad poprzednią wiadomością: poczekaj albo przerwij',
        );
      const { message, run } = await this.post(tx, user, conv, input.message);
      return { conversation: conversationDto({ ...conv, updatedAt: new Date() }, run.status), message, run };
    });
  }

  async update(
    user: AuthUser,
    id: string,
    input: UpdateAssistantConversationInput,
  ): Promise<AssistantConversationDto> {
    return this.db.transaction(async (tx) => {
      await this.own(user, id, tx);
      const set: Partial<ConversationRow> = {};
      if (input.title !== undefined) set.title = input.title;
      if (input.archived !== undefined) set.archivedAt = input.archived ? new Date() : null;
      const [c] = await tx
        .update(assistantConversations)
        .set(set)
        .where(eq(assistantConversations.id, id))
        .returning();
      await this.audit.record(tx, {
        type: 'assistant.conversation.updated',
        actorId: user.id,
        objectType: 'assistant_conversation',
        objectId: id,
        data: { renamed: input.title !== undefined, archived: input.archived },
      });
      const st = await this.lastStatuses([id]);
      return conversationDto(c!, st.get(id) ?? null);
    });
  }

  /** Usunięcie rozmowy razem z wiadomościami; liczniki zużycia (przebiegi) zostają bez treści. */
  async remove(user: AuthUser, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.own(user, id, tx);
      await tx
        .update(assistantRuns)
        .set({ status: 'cancelled', finishedAt: new Date() })
        .where(
          and(
            eq(assistantRuns.conversationId, id),
            inArray(assistantRuns.status, ['queued', 'running', 'awaiting_confirmation']),
          ),
        );
      await tx
        .update(assistantRuns)
        .set({ conversationId: null, pending: null })
        .where(eq(assistantRuns.conversationId, id));
      await tx.delete(assistantConversations).where(eq(assistantConversations.id, id));
      await this.audit.record(tx, {
        type: 'assistant.conversation.deleted',
        actorId: user.id,
        objectType: 'assistant_conversation',
        objectId: id,
        data: {},
      });
    });
  }

  private async ownRun(user: AuthUser, id: string, tx: DbOrTx = this.db): Promise<RunRow> {
    const [r] = await tx
      .select()
      .from(assistantRuns)
      .where(and(eq(assistantRuns.id, id), eq(assistantRuns.requestedBy, user.id)));
    if (r?.trigger !== 'chat') throw new NotFoundException('Nie znaleziono przebiegu');
    return r;
  }

  async run(user: AuthUser, id: string): Promise<AssistantRunDto> {
    return runDto(await this.ownRun(user, id));
  }

  /** Dostęp do strumienia przebiegu (SSE). */
  runForStream(user: AuthUser, id: string): Promise<RunRow> {
    return this.ownRun(user, id);
  }

  async confirm(user: AuthUser, id: string, input: ConfirmAssistantRunInput): Promise<AssistantRunDto> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from ${assistantRuns} where id = ${id} for update`);
      const run = await this.ownRun(user, id, tx);
      const pending = run.pending as PendingConfirm | null;
      if (run.status !== 'awaiting_confirmation' || pending?.kind !== 'confirm')
        throw new ConflictException('Ten przebieg nie czeka na potwierdzenie');
      const c = pending.confirms.find((x) => x.callId === input.callId);
      if (!c) throw new NotFoundException('Nie znaleziono prośby o potwierdzenie');
      if (c.status !== 'pending') throw new ConflictException('Ta prośba jest już rozstrzygnięta');
      c.status = input.approve ? 'approved' : 'rejected';
      const decided = pending.confirms.every((x) => x.status !== 'pending');
      const [r] = await tx
        .update(assistantRuns)
        .set({ pending, status: decided ? 'queued' : 'awaiting_confirmation' })
        .where(eq(assistantRuns.id, id))
        .returning();
      // Karta w rozmowie pokazuje decyzję od razu (worker uzupełni wyniki po wznowieniu).
      const [m] = await tx
        .select()
        .from(assistantMessages)
        .where(and(eq(assistantMessages.runId, id), eq(assistantMessages.role, 'assistant')));
      if (m)
        await tx
          .update(assistantMessages)
          .set({
            content: (m.content as AssistantBlock[]).map((b) =>
              b.type === 'confirm' && b.callId === input.callId
                ? { ...b, status: input.approve ? 'approved' : 'rejected' }
                : b,
            ),
          })
          .where(eq(assistantMessages.id, m.id));
      await this.audit.record(tx, {
        type: input.approve ? 'assistant.action.approved' : 'assistant.action.rejected',
        actorId: user.id,
        objectType: 'assistant_conversation',
        objectId: run.conversationId ?? id,
        data: { runId: id, callId: input.callId },
      });
      if (decided) await tx.execute(sql`select pg_notify(${ASSISTANT_CHANNEL}, ${id})`);
      return runDto(r!);
    });
  }

  async cancel(user: AuthUser, id: string): Promise<AssistantRunDto> {
    return this.db.transaction(async (tx) => {
      const run = await this.ownRun(user, id, tx);
      if (!isRunActive(run.status) && run.status !== 'awaiting_confirmation') return runDto(run);
      // Przebieg w toku zatrzyma worker przy najbliższym sprawdzeniu; czekający i w kolejce: od razu.
      const [r] = await tx
        .update(assistantRuns)
        .set({
          status: 'cancelled',
          ...(run.status === 'running' ? {} : { finishedAt: new Date(), pending: null }),
        })
        .where(eq(assistantRuns.id, id))
        .returning();
      await this.audit.record(tx, {
        type: 'assistant.run.cancelled',
        actorId: user.id,
        objectType: 'assistant_conversation',
        objectId: run.conversationId ?? id,
        data: { runId: id },
      });
      return runDto(r!);
    });
  }
}
