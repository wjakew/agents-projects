import {
  agents,
  artifacts,
  chatChannels,
  chatMessages,
  chatReactions,
  chatReads,
  type Db,
  type DbOrTx,
  diagrams,
  notes,
  principals,
  projects,
  tasks,
  users,
} from '@ap/db';
import {
  CHAT_DEFAULT_CHANNEL,
  CHAT_WALL_SLUG,
  type ChatChannelDto,
  type ChatChannelKind,
  type ChatMessageDto,
  type ChatMessageListQuery,
  type ChatMessagePageDto,
  type ChatReaction,
  type ChatReactionDto,
  type ChatRefDto,
  type ChatRefType,
  type ChatSource,
  type ChatUnreadDto,
  type CreateChatChannelInput,
  type CreateChatMessageInput,
  chatSlug,
  findChatRefs,
  findMentions,
  type PrincipalRef,
  type ProjectRef,
  type TaskStatus,
  type UpdateChatChannelInput,
  type UpdateChatMessageInput,
} from '@ap/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  type Column,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { AgentAuthService } from '../agents/agent-auth.service';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { authorId } from '../common/request-context';
import { InjectDb } from '../db/db.module';
import { assertCan, inScope } from '../work/access';
import { asRef, iso, isoOrNull, pref } from '../work/common';
import { excerpt } from '../work/notes.service';
import { NotificationsService, type NotifyItem } from '../work/notifications.service';

type ChannelRow = typeof chatChannels.$inferSelect;
type MessageRow = typeof chatMessages.$inferSelect;

/** Kanały zakładane przy pierwszym użyciu czatu (bez migracji danych). */
const DEFAULT_CHANNELS: (typeof chatChannels.$inferInsert)[] = [
  {
    slug: CHAT_WALL_SLUG,
    name: 'Tablica',
    kind: 'wall',
    topic: 'Ogłoszenia i dyskusje widoczne dla całego zespołu i agentów z dostępem do czatu.',
  },
  { slug: CHAT_DEFAULT_CHANNEL, name: 'ogólny', kind: 'channel', topic: 'Rozmowy całego zespołu.' },
];

const REF_RESOURCE = {
  project: 'projects',
  task: 'tasks',
  note: 'notes',
  diagram: 'diagrams',
  artifact: 'artifacts',
} as const;

interface ResolvedRef {
  type: ChatRefType;
  id: string;
  key: string;
  title: string;
  status: TaskStatus | null;
  project: ProjectRef | null;
  projectId: string | null;
  leadId: string | null;
  deleted: boolean;
}

/**
 * Czat i Tablica (ADR-028). Kanały są globalne: czyta każdy człowiek i agent z uprawnieniem chat.read.
 * Piszą ludzie poza rolą Viewer i agenci z chat.create; edytuje autor, usuwa autor albo administrator.
 * Kanały zakładają ludzie; zmienia je i przypina wiadomości twórca kanału albo administrator.
 * Odnośniki #KLUCZ są zapisywane jako id obiektów, a tytuł i status czytane przy odczycie, z kontrolą
 * zakresu czytającego: obiekt spoza zakresu agenta albo w koszu jest „niedostępny”, bez tytułu.
 */
@Injectable()
export class ChatService {
  private defaultsReady = false;

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly agentAuth: AgentAuthService,
  ) {}

  // ---------- Kanały ----------

  private async ensureDefaults(): Promise<void> {
    if (this.defaultsReady) return;
    await this.db.transaction(async (tx) => {
      for (const c of DEFAULT_CHANNELS) {
        const [row] = await tx.insert(chatChannels).values(c).onConflictDoNothing().returning();
        if (row)
          await this.audit.record(tx, {
            type: 'chat_channel.created',
            actorId: null,
            objectType: 'chat_channel',
            objectId: row.id,
            data: { key: row.slug, name: row.name, kind: row.kind },
          });
      }
    });
    this.defaultsReady = true;
  }

  private canManage(actor: Actor, c: ChannelRow): boolean {
    if (actor.kind !== 'user' || actor.role === 'viewer') return false;
    return actor.role === 'admin' || (c.kind === 'channel' && c.createdBy === actor.id);
  }

  private async channelRow(slug: string, db: DbOrTx = this.db): Promise<ChannelRow> {
    await this.ensureDefaults();
    let [c] = await db.select().from(chatChannels).where(eq(chatChannels.slug, slug));
    // Kanał domyślny zniknął (np. odtworzenie bazy): zakładamy go ponownie.
    if (!c && DEFAULT_CHANNELS.some((d) => d.slug === slug)) {
      this.defaultsReady = false;
      await this.ensureDefaults();
      [c] = await db.select().from(chatChannels).where(eq(chatChannels.slug, slug));
    }
    if (!c) throw new NotFoundException('Nie znaleziono kanału');
    return c;
  }

  /** Początek liczenia nieprzeczytanych dla osoby bez znacznika: chwila założenia konta. */
  private unreadSince(actor: Actor) {
    return sql`coalesce(${chatReads.lastReadAt}, (select created_at from principals where id = ${actor.id}))`;
  }

  private async channelDtos(actor: Actor, where: SQL | undefined): Promise<ChatChannelDto[]> {
    const since = this.unreadSince(actor);
    const base = sql`${chatMessages.channelId} = ${chatChannels.id} and ${chatMessages.deletedAt} is null`;
    const rows = await this.db
      .select({
        c: chatChannels,
        createdBy: pref(principals),
        unread: sql<number>`(select count(*) from ${chatMessages} where ${base} and ${chatMessages.parentId} is null and ${chatMessages.authorId} is distinct from ${actor.id} and ${chatMessages.createdAt} > ${since})::int`,
        mentions: sql<number>`(select count(*) from ${chatMessages} where ${base} and ${actor.id} = any(${chatMessages.mentions}) and ${chatMessages.createdAt} > ${since})::int`,
        last: sql<Date | null>`(select max(${chatMessages.createdAt}) from ${chatMessages} where ${base})`,
      })
      .from(chatChannels)
      .leftJoin(principals, eq(principals.id, chatChannels.createdBy))
      .leftJoin(chatReads, and(eq(chatReads.channelId, chatChannels.id), eq(chatReads.principalId, actor.id)))
      .where(where)
      .orderBy(sql`${chatChannels.kind} = 'wall' desc`, asc(chatChannels.name));
    return rows.map((r) => ({
      id: r.c.id,
      slug: r.c.slug,
      name: r.c.name,
      topic: r.c.topic,
      kind: r.c.kind,
      createdBy: asRef(r.createdBy),
      createdAt: iso(r.c.createdAt),
      archived: !!r.c.archivedAt,
      unread: Number(r.unread),
      mentions: Number(r.mentions),
      lastMessageAt: r.last ? iso(new Date(r.last)) : null,
      canManage: this.canManage(actor, r.c),
    }));
  }

  async channels(actor: Actor, includeArchived = false): Promise<ChatChannelDto[]> {
    assertCan(actor, 'chat', 'read');
    await this.ensureDefaults();
    const where = includeArchived ? undefined : isNull(chatChannels.archivedAt);
    const list = await this.channelDtos(actor, where);
    if (list.some((c) => c.kind === 'wall')) return list;
    this.defaultsReady = false;
    await this.ensureDefaults();
    return this.channelDtos(actor, where);
  }

  async channel(actor: Actor, slug: string): Promise<ChatChannelDto> {
    assertCan(actor, 'chat', 'read');
    const c = await this.channelRow(slug);
    return (await this.channelDtos(actor, eq(chatChannels.id, c.id)))[0]!;
  }

  async createChannel(actor: Actor, input: CreateChatChannelInput): Promise<ChatChannelDto> {
    if (actor.kind === 'agent') throw new ForbiddenException('Kanały zakładają ludzie');
    assertCan(actor, 'chat', 'create');
    await this.ensureDefaults();
    const slug = chatSlug(input.name);
    const row = await this.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(chatChannels)
        .values({ slug, name: input.name, topic: input.topic, kind: 'channel', createdBy: actor.id })
        .onConflictDoNothing()
        .returning();
      if (!c) throw new ConflictException('Kanał o takiej nazwie już istnieje');
      await this.audit.record(tx, {
        type: 'chat_channel.created',
        actorId: actor.id,
        objectType: 'chat_channel',
        objectId: c.id,
        data: { key: c.slug, name: c.name, kind: c.kind },
      });
      return c;
    });
    return this.channel(actor, row.slug);
  }

  async updateChannel(actor: Actor, slug: string, input: UpdateChatChannelInput): Promise<ChatChannelDto> {
    assertCan(actor, 'chat', 'update');
    const c = await this.channelRow(slug);
    if (!this.canManage(actor, c))
      throw new ForbiddenException('Kanał może zmienić jego twórca albo administrator');
    if (c.kind === 'wall' && input.archived) throw new BadRequestException('Tablicy nie można zarchiwizować');
    const set: Partial<typeof chatChannels.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) set.name = input.name;
    if (input.topic !== undefined) set.topic = input.topic;
    if (input.archived !== undefined) set.archivedAt = input.archived ? (c.archivedAt ?? new Date()) : null;
    await this.db.transaction(async (tx) => {
      await tx.update(chatChannels).set(set).where(eq(chatChannels.id, c.id));
      await this.audit.record(tx, {
        type: 'chat_channel.updated',
        actorId: actor.id,
        objectType: 'chat_channel',
        objectId: c.id,
        data: { key: c.slug, name: input.name, topic: input.topic, archived: input.archived },
      });
    });
    return this.channel(actor, slug);
  }

  // ---------- Odczyt wiadomości ----------

  /** Wiadomość widoczna na liście: nieusunięta albo usunięta z odpowiedziami (ślad wątku). */
  private readonly listed = or(isNull(chatMessages.deletedAt), gt(chatMessages.replyCount, 0));

  async messages(actor: Actor, slug: string, q: ChatMessageListQuery): Promise<ChatMessagePageDto> {
    assertCan(actor, 'chat', 'read');
    const c = await this.channelRow(slug);
    const where = [eq(chatMessages.channelId, c.id), isNull(chatMessages.parentId), this.listed];
    const forward = !!q.after;
    if (q.after) where.push(gt(chatMessages.id, q.after));
    if (q.before) where.push(lt(chatMessages.id, q.before));
    const rows = await this.db
      .select()
      .from(chatMessages)
      .where(and(...where))
      .orderBy(forward ? asc(chatMessages.id) : desc(chatMessages.id))
      .limit(q.limit + 1);
    const hasMore = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    if (!forward) page.reverse();
    const [read] = await this.db
      .select({ at: chatReads.lastReadAt })
      .from(chatReads)
      .where(and(eq(chatReads.channelId, c.id), eq(chatReads.principalId, actor.id)));
    return { items: await this.hydrate(actor, page, [c]), hasMore, lastReadAt: isoOrNull(read?.at ?? null) };
  }

  async pinned(actor: Actor, slug: string): Promise<ChatMessageDto[]> {
    assertCan(actor, 'chat', 'read');
    const c = await this.channelRow(slug);
    const rows = await this.db
      .select()
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.channelId, c.id),
          isNotNull(chatMessages.pinnedAt),
          isNull(chatMessages.deletedAt),
        ),
      )
      .orderBy(desc(chatMessages.pinnedAt))
      .limit(50);
    return this.hydrate(actor, rows, [c]);
  }

  private async messageRow(id: string, db: DbOrTx = this.db): Promise<{ m: MessageRow; c: ChannelRow }> {
    const [r] = await db
      .select({ m: chatMessages, c: chatChannels })
      .from(chatMessages)
      .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
      .where(eq(chatMessages.id, id));
    if (!r) throw new NotFoundException('Nie znaleziono wiadomości');
    return r;
  }

  async message(actor: Actor, id: string): Promise<ChatMessageDto> {
    assertCan(actor, 'chat', 'read');
    const { m, c } = await this.messageRow(id);
    if (m.deletedAt && !m.replyCount) throw new NotFoundException('Nie znaleziono wiadomości');
    return (await this.hydrate(actor, [m], [c]))[0]!;
  }

  async replies(actor: Actor, id: string): Promise<ChatMessageDto[]> {
    assertCan(actor, 'chat', 'read');
    const { m, c } = await this.messageRow(id);
    if (m.parentId) throw new NotFoundException('Wątek zaczyna się od wiadomości głównej');
    const rows = await this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.parentId, m.id), isNull(chatMessages.deletedAt)))
      .orderBy(asc(chatMessages.id))
      .limit(500);
    return this.hydrate(actor, rows, [c]);
  }

  // ---------- Nieprzeczytane ----------

  async unread(actor: Actor): Promise<ChatUnreadDto> {
    const list = await this.channels(actor);
    return {
      unread: list.reduce((n, c) => n + c.unread, 0),
      mentions: list.reduce((n, c) => n + c.mentions, 0),
    };
  }

  /** Znacznik przeczytania przesuwa się tylko do przodu. */
  async markRead(actor: Actor, slug: string, messageId?: string): Promise<ChatUnreadDto> {
    assertCan(actor, 'chat', 'read');
    const c = await this.channelRow(slug);
    let at = new Date();
    if (messageId) {
      const { m } = await this.messageRow(messageId);
      if (m.channelId !== c.id) throw new BadRequestException('Wiadomość jest z innego kanału');
      at = m.createdAt;
    }
    await this.db
      .insert(chatReads)
      .values({ principalId: actor.id, channelId: c.id, lastReadAt: at })
      .onConflictDoUpdate({
        target: [chatReads.principalId, chatReads.channelId],
        set: { lastReadAt: sql`greatest(${chatReads.lastReadAt}, excluded.last_read_at)` },
      });
    return this.unread(actor);
  }

  // ---------- Zapis ----------

  /** Aktywni ludzie i agenci z dostępem do czatu (tylko ich da się wspomnieć z powiadomieniem). */
  private async mentionsIn(body: string): Promise<string[]> {
    const people = await this.db
      .select({ id: principals.id, name: principals.displayName, kind: principals.kind })
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(or(and(eq(users.status, 'active'), isNull(users.deletedAt)), eq(agents.status, 'active')));
    const kinds = new Map(people.map((p) => [p.id, p.kind]));
    const out: string[] = [];
    for (const id of findMentions(body, people)) {
      if (kinds.get(id) === 'agent') {
        const a = await this.agentAuth.loadAgent(id);
        if (!a?.permissions.chat.includes('read')) continue;
      }
      out.push(id);
    }
    return out;
  }

  /** Odnośniki z treści, które autor widzi (inaczej nie zapisujemy id, zostaje sam tekst). */
  private async refsIn(actor: Actor, body: string): Promise<{ type: ChatRefType; id: string }[]> {
    const tokens = findChatRefs(body);
    if (!tokens.length) return [];
    const found = await this.lookupRefs({ keys: tokens.map((t) => t.key) });
    const visible = found.filter((r) => !r.deleted && this.refVisible(actor, r));
    return tokens
      .map((t) => visible.find((r) => r.type === t.type && r.key === t.key))
      .filter((r): r is ResolvedRef => !!r)
      .map((r) => ({ type: r.type, id: r.id }));
  }

  private refVisible(actor: Actor, r: ResolvedRef): boolean {
    if (actor.kind === 'user') return true;
    if (!actor.permissions[REF_RESOURCE[r.type]]?.includes('read')) return false;
    return inScope(actor, { projectId: r.projectId, leadId: r.leadId });
  }

  async create(
    actor: Actor,
    slug: string,
    input: CreateChatMessageInput,
    source: ChatSource,
  ): Promise<ChatMessageDto> {
    assertCan(actor, 'chat', 'create');
    const c = await this.channelRow(slug);
    if (c.archivedAt) throw new ConflictException('Kanał jest zarchiwizowany: nie można w nim pisać');
    let parent: MessageRow | null = null;
    if (input.parentId) {
      const p = await this.messageRow(input.parentId);
      if (p.c.id !== c.id || p.m.deletedAt)
        throw new NotFoundException('Nie znaleziono wiadomości, na którą odpowiadasz');
      if (p.m.parentId) throw new BadRequestException('Odpowiadaj w wątku wiadomości głównej');
      parent = p.m;
    }
    const title = input.title ?? null;
    if (title && (c.kind !== 'wall' || parent))
      throw new BadRequestException('Tytuł mają tylko posty na Tablicy');
    const mentions = await this.mentionsIn(input.body);
    const refs = await this.refsIn(actor, input.body);
    const id = await this.db.transaction(async (tx) => {
      const now = new Date();
      const [m] = await tx
        .insert(chatMessages)
        .values({
          channelId: c.id,
          parentId: parent?.id ?? null,
          authorId: authorId(actor.id),
          title,
          bodyMd: input.body,
          mentions,
          refs,
          source,
          createdAt: now,
        })
        .returning({ id: chatMessages.id });
      if (parent)
        await tx
          .update(chatMessages)
          .set({ replyCount: sql`${chatMessages.replyCount} + 1`, lastReplyAt: now })
          .where(eq(chatMessages.id, parent.id));
      await this.audit.record(tx, {
        type: 'chat_message.created',
        actorId: actor.id,
        objectType: 'chat_message',
        objectId: m!.id,
        data: {
          key: c.slug,
          channel: c.slug,
          messageId: m!.id,
          parentId: parent?.id ?? null,
          title,
          excerpt: excerpt(input.body, 200),
          mentions,
        },
      });
      const items: NotifyItem[] = mentions.map((recipientId) =>
        this.notifyItem(c, m!.id, recipientId, 'mention', title, input.body),
      );
      // Odpowiedź w wątku: autor wiadomości głównej dostaje powiadomienie (o ile nie był wspomniany).
      if (parent?.authorId)
        items.push(this.notifyItem(c, m!.id, parent.authorId, 'comment', parent.title, input.body));
      await this.notifications.notify(tx, actor.id, items);
      return m!.id;
    });
    return this.message(actor, id);
  }

  private notifyItem(
    c: ChannelRow,
    messageId: string,
    recipientId: string,
    type: 'mention' | 'comment',
    title: string | null,
    body: string,
  ): NotifyItem {
    return {
      recipientId,
      type,
      objectType: 'chat_message',
      objectId: messageId,
      objectKey: c.slug,
      title: c.kind === 'wall' ? (title ?? 'Tablica') : `#${c.name}`,
      excerpt: excerpt(body, 200),
      projectId: null,
      sourceId: messageId,
    };
  }

  /** Wiadomość do zmiany: istnieje, nieusunięta, autor = aktor. */
  private async own(actor: Actor, id: string, verb: string) {
    const r = await this.messageRow(id);
    if (r.m.deletedAt) throw new NotFoundException('Nie znaleziono wiadomości');
    if (r.m.authorId !== actor.id) throw new ForbiddenException(`Wiadomość może ${verb} tylko autor`);
    return r;
  }

  async update(actor: Actor, id: string, input: UpdateChatMessageInput): Promise<ChatMessageDto> {
    assertCan(actor, 'chat', 'update');
    const { m, c } = await this.own(actor, id, 'edytować');
    const title = input.title === undefined ? m.title : input.title;
    if (title && (c.kind !== 'wall' || m.parentId))
      throw new BadRequestException('Tytuł mają tylko posty na Tablicy');
    const mentions = await this.mentionsIn(input.body);
    const refs = await this.refsIn(actor, input.body);
    const added = mentions.filter((p) => !m.mentions.includes(p));
    await this.db.transaction(async (tx) => {
      await tx
        .update(chatMessages)
        .set({ bodyMd: input.body, title, mentions, refs, editedAt: new Date() })
        .where(eq(chatMessages.id, id));
      await this.audit.record(tx, {
        type: 'chat_message.updated',
        actorId: actor.id,
        objectType: 'chat_message',
        objectId: id,
        data: {
          key: c.slug,
          channel: c.slug,
          messageId: id,
          parentId: m.parentId,
          excerpt: excerpt(input.body, 200),
          mentions,
        },
      });
      await this.notifications.notify(
        tx,
        actor.id,
        added.map((p) => this.notifyItem(c, id, p, 'mention', title, input.body)),
      );
    });
    return this.message(actor, id);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    assertCan(actor, 'chat', 'delete');
    const { m, c } = await this.messageRow(id);
    if (m.deletedAt) throw new NotFoundException('Nie znaleziono wiadomości');
    const admin = actor.kind === 'user' && actor.role === 'admin';
    if (m.authorId !== actor.id && !admin)
      throw new ForbiddenException('Wiadomość może usunąć autor albo administrator');
    await this.db.transaction(async (tx) => {
      await tx
        .update(chatMessages)
        .set({ deletedAt: new Date(), pinnedAt: null, pinnedBy: null })
        .where(eq(chatMessages.id, id));
      if (m.parentId)
        await tx
          .update(chatMessages)
          .set({ replyCount: sql`greatest(${chatMessages.replyCount} - 1, 0)` })
          .where(eq(chatMessages.id, m.parentId));
      await this.audit.record(tx, {
        type: 'chat_message.deleted',
        actorId: actor.id,
        objectType: 'chat_message',
        objectId: id,
        data: { key: c.slug, channel: c.slug, messageId: id, parentId: m.parentId },
      });
    });
  }

  async react(actor: Actor, id: string, code: ChatReaction, on: boolean): Promise<ChatMessageDto> {
    assertCan(actor, 'chat', 'create');
    const { m, c } = await this.messageRow(id);
    if (m.deletedAt) throw new NotFoundException('Nie znaleziono wiadomości');
    await this.db.transaction(async (tx) => {
      const changed = on
        ? await tx
            .insert(chatReactions)
            .values({ messageId: id, principalId: actor.id, code })
            .onConflictDoNothing()
            .returning({ code: chatReactions.code })
        : await tx
            .delete(chatReactions)
            .where(
              and(
                eq(chatReactions.messageId, id),
                eq(chatReactions.principalId, actor.id),
                eq(chatReactions.code, code),
              ),
            )
            .returning({ code: chatReactions.code });
      if (changed.length)
        await this.audit.record(tx, {
          type: 'chat_message.reacted',
          actorId: actor.id,
          objectType: 'chat_message',
          objectId: id,
          data: { key: c.slug, channel: c.slug, messageId: id, parentId: m.parentId, code, added: on },
        });
    });
    return this.message(actor, id);
  }

  async pin(actor: Actor, id: string, on: boolean): Promise<ChatMessageDto> {
    const { m, c } = await this.messageRow(id);
    if (m.deletedAt) throw new NotFoundException('Nie znaleziono wiadomości');
    if (!this.canManage(actor, c))
      throw new ForbiddenException('Przypinać może twórca kanału albo administrator');
    if (m.parentId) throw new BadRequestException('Przypiąć można tylko wiadomość główną');
    if (!!m.pinnedAt === on) return this.message(actor, id);
    await this.db.transaction(async (tx) => {
      await tx
        .update(chatMessages)
        .set(on ? { pinnedAt: new Date(), pinnedBy: actor.id } : { pinnedAt: null, pinnedBy: null })
        .where(eq(chatMessages.id, id));
      await this.audit.record(tx, {
        type: 'chat_message.pinned',
        actorId: actor.id,
        objectType: 'chat_message',
        objectId: id,
        data: { key: c.slug, channel: c.slug, messageId: id, pinned: on },
      });
    });
    return this.message(actor, id);
  }

  // ---------- Składanie odpowiedzi ----------

  /** Obiekty po id (odczyt) albo kluczu (zapis), z projektem i jego liderem do sprawdzenia zakresu. */
  private async lookupRefs(by: { ids?: string[]; keys?: string[] }): Promise<ResolvedRef[]> {
    const out: ResolvedRef[] = [];
    const match = (idCol: Column, keyCol: Column) =>
      by.ids ? inArray(idCol, by.ids) : inArray(keyCol, by.keys!);
    if (!(by.ids ?? by.keys)?.length) return out;
    const proj = (r: { pKey: string | null; pName: string | null }) =>
      r.pKey ? { key: r.pKey, name: r.pName! } : null;

    const ps = await this.db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        leadId: projects.leadId,
        del: projects.deletedAt,
      })
      .from(projects)
      .where(match(projects.id, projects.key));
    for (const p of ps)
      out.push({
        type: 'project',
        id: p.id,
        key: p.key,
        title: p.name,
        status: null,
        project: { key: p.key, name: p.name },
        projectId: p.id,
        leadId: p.leadId,
        deleted: !!p.del,
      });

    const withProject = async (
      type: Exclude<ChatRefType, 'project'>,
      t: typeof tasks | typeof notes | typeof diagrams | typeof artifacts,
    ) => {
      const rows = await this.db
        .select({
          id: t.id,
          key: t.key,
          title: t.title,
          status: type === 'task' ? tasks.status : sql<null>`null`,
          projectId: t.projectId,
          del: t.deletedAt,
          pKey: projects.key,
          pName: projects.name,
          leadId: projects.leadId,
          pDel: projects.deletedAt,
        })
        .from(t)
        .leftJoin(projects, eq(projects.id, t.projectId))
        .where(match(t.id, t.key));
      for (const r of rows)
        out.push({
          type,
          id: r.id,
          key: r.key,
          title: r.title,
          status: (r.status as TaskStatus | null) ?? null,
          project: proj(r),
          projectId: r.projectId,
          leadId: r.leadId,
          deleted: !!r.del || !!r.pDel,
        });
    };
    await withProject('task', tasks);
    await withProject('note', notes);
    await withProject('diagram', diagrams);
    await withProject('artifact', artifacts);
    return out;
  }

  private async hydrate(actor: Actor, rows: MessageRow[], channels: ChannelRow[]): Promise<ChatMessageDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const chan = new Map(channels.map((c) => [c.id, c]));

    // Odpowiedzi: ostatni autorzy (do 3) każdego wątku.
    const threaded = rows.filter((r) => r.replyCount > 0).map((r) => r.id);
    const replyAuthors = threaded.length
      ? await this.db
          .select({
            parentId: chatMessages.parentId,
            authorId: chatMessages.authorId,
            last: sql<string>`max(${chatMessages.id}::text)`,
          })
          .from(chatMessages)
          .where(and(inArray(chatMessages.parentId, threaded), isNull(chatMessages.deletedAt)))
          .groupBy(chatMessages.parentId, chatMessages.authorId)
      : [];

    const reactions = await this.db
      .select({
        messageId: chatReactions.messageId,
        code: chatReactions.code,
        principalId: chatReactions.principalId,
        name: principals.displayName,
      })
      .from(chatReactions)
      .innerJoin(principals, eq(principals.id, chatReactions.principalId))
      .where(inArray(chatReactions.messageId, ids))
      .orderBy(asc(chatReactions.createdAt));

    const peopleIds = new Set<string>();
    for (const r of rows) {
      if (r.authorId) peopleIds.add(r.authorId);
      if (r.pinnedBy) peopleIds.add(r.pinnedBy);
      for (const m of r.mentions) peopleIds.add(m);
    }
    for (const a of replyAuthors) if (a.authorId) peopleIds.add(a.authorId);
    const people = peopleIds.size
      ? ((await this.db
          .select(pref(principals))
          .from(principals)
          .where(inArray(principals.id, [...peopleIds]))) as PrincipalRef[])
      : [];
    const person = new Map(people.map((p) => [p.id, p]));

    const refIds = [...new Set(rows.flatMap((r) => r.refs.map((x) => x.id)))];
    const resolved = await this.lookupRefs({ ids: refIds });
    const refById = new Map(resolved.map((r) => [`${r.type}:${r.id}`, r]));

    return rows.map((r): ChatMessageDto => {
      const c = chan.get(r.channelId)!;
      const deleted = !!r.deletedAt;
      const refs: ChatRefDto[] = deleted
        ? []
        : r.refs.flatMap((x) => {
            const o = refById.get(`${x.type}:${x.id}`);
            if (!o) return [];
            const ok = !o.deleted && this.refVisible(actor, o);
            return [
              {
                type: o.type,
                key: o.key,
                available: ok,
                title: ok ? o.title : null,
                status: ok ? o.status : null,
                project: ok ? o.project : null,
              },
            ];
          });
      const byCode = new Map<string, ChatReactionDto>();
      if (!deleted)
        for (const x of reactions.filter((x) => x.messageId === r.id)) {
          const e = byCode.get(x.code) ?? { code: x.code as ChatReaction, count: 0, mine: false, by: [] };
          e.count += 1;
          if (x.principalId === actor.id) e.mine = true;
          if (e.by.length < 5) e.by.push(x.name);
          byCode.set(x.code, e);
        }
      const authors = replyAuthors
        .filter((a) => a.parentId === r.id && a.authorId)
        .sort((a, b) => (a.last < b.last ? 1 : -1))
        .slice(0, 3)
        .map((a) => person.get(a.authorId!))
        .filter((p): p is PrincipalRef => !!p);
      return {
        id: r.id,
        channel: { slug: c.slug, name: c.name, kind: c.kind as ChatChannelKind },
        parentId: r.parentId,
        author: r.authorId ? (person.get(r.authorId) ?? null) : null,
        title: deleted ? null : r.title,
        body: deleted ? '' : r.bodyMd,
        mentions: deleted ? [] : r.mentions.map((id) => person.get(id)).filter((p): p is PrincipalRef => !!p),
        refs,
        reactions: [...byCode.values()],
        replyCount: r.replyCount,
        lastReplyAt: isoOrNull(r.lastReplyAt),
        replyAuthors: authors,
        pinned: r.pinnedAt
          ? { by: r.pinnedBy ? (person.get(r.pinnedBy) ?? null) : null, at: iso(r.pinnedAt) }
          : null,
        source: r.source as ChatSource,
        createdAt: iso(r.createdAt),
        editedAt: isoOrNull(r.editedAt),
        deleted,
      };
    });
  }
}
