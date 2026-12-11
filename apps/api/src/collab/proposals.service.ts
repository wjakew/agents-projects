import { agents, changeRequests, type Db, projects } from '@ap/db';
import {
  type ChangeRequestDto,
  createDiagramSchema,
  createNoteSchema,
  createProjectSchema,
  createTaskSchema,
  type DiagramProposalPreviewDto,
  diagramOpsSchema,
  putDiagramDocSchema,
  updateDiagramSchema,
  updateNoteSchema,
  updateProjectSchema,
  updateTaskSchema,
} from '@ap/shared';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, type SQL } from 'drizzle-orm';
import { AgentAuthService } from '../agents/agent-auth.service';
import { AuditService } from '../audit/audit.service';
import type { Actor, AgentActor, AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { DiagramsService } from '../work/diagrams.service';
import { DraftsService } from '../work/drafts.service';
import { NotesService } from '../work/notes.service';
import { NotificationsService } from '../work/notifications.service';
import { ProjectsService } from '../work/projects.service';
import { TasksService } from '../work/tasks.service';

/**
 * Propozycje agentów w trybie draft. Akceptacja wykonuje zapis jako agent (z pełnym zapisem
 * na czas tej operacji), więc uprawnienia i zakres agenta są sprawdzane ponownie w chwili
 * akceptacji, a zdarzenie ma autora-agenta i pole approvedBy.
 *
 * Akceptuje albo odrzuca: administrator, właściciel agenta albo lider projektu, którego dotyczy zmiana.
 */
@Injectable()
export class ProposalsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly drafts: DraftsService,
    private readonly notifications: NotificationsService,
    private readonly agentAuth: AgentAuthService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly projectsSvc: ProjectsService,
    private readonly diagrams: DiagramsService,
  ) {}

  async list(
    actor: Actor,
    q: { status: 'pending' | 'accepted' | 'rejected' | 'failed' | 'all'; agent?: string },
  ): Promise<ChangeRequestDto[]> {
    const where: (SQL | undefined)[] = [];
    if (q.status !== 'all') where.push(eq(changeRequests.status, q.status));
    // Agent widzi tylko własne propozycje.
    if (actor.kind === 'agent') where.push(eq(changeRequests.agentId, actor.id));
    else if (q.agent) where.push(eq(changeRequests.agentId, q.agent));
    return this.drafts.load(where, 200, q.status === 'pending' ? 'asc' : 'desc');
  }

  async get(actor: Actor, id: string): Promise<ChangeRequestDto> {
    const where: (SQL | undefined)[] = [eq(changeRequests.id, id)];
    if (actor.kind === 'agent') where.push(eq(changeRequests.agentId, actor.id));
    const [dto] = await this.drafts.load(where, 1);
    if (!dto) throw new NotFoundException('Nie znaleziono propozycji');
    return dto;
  }

  /** Podgląd propozycji zmiany diagramu na bieżącej wersji (tylko diagramy). */
  async diagramPreview(
    actor: Actor,
    id: string,
    theme: 'light' | 'dark',
  ): Promise<DiagramProposalPreviewDto> {
    const where: (SQL | undefined)[] = [eq(changeRequests.id, id)];
    if (actor.kind === 'agent') where.push(eq(changeRequests.agentId, actor.id));
    const [cr] = await this.db
      .select()
      .from(changeRequests)
      .where(and(...where));
    if (!cr) throw new NotFoundException('Nie znaleziono propozycji');
    if (cr.objectType !== 'diagram') throw new NotFoundException('Podgląd jest dostępny tylko dla diagramów');
    return this.diagrams.proposalPreview(actor, cr, theme);
  }

  private async assertCanDecide(user: AuthUser, cr: typeof changeRequests.$inferSelect) {
    if (user.role === 'viewer') throw new ForbiddenException('Rola Viewer nie rozpatruje propozycji');
    if (user.role === 'admin') return;
    const [a] = await this.db
      .select({ ownerId: agents.ownerId })
      .from(agents)
      .where(eq(agents.id, cr.agentId));
    if (a?.ownerId === user.id) return;
    if (cr.projectId) {
      const [p] = await this.db
        .select({ leadId: projects.leadId })
        .from(projects)
        .where(eq(projects.id, cr.projectId));
      if (p?.leadId === user.id) return;
    }
    throw new ForbiddenException(
      'Propozycję rozpatruje właściciel agenta, lider projektu albo administrator',
    );
  }

  /** Zajęcie propozycji: tylko jedna decyzja wygrywa przy równoczesnych kliknięciach. */
  private async claim(user: AuthUser, id: string, status: 'accepted' | 'rejected', reason?: string) {
    const [cur] = await this.db.select().from(changeRequests).where(eq(changeRequests.id, id));
    if (!cur) throw new NotFoundException('Nie znaleziono propozycji');
    await this.assertCanDecide(user, cur);
    const [cr] = await this.db
      .update(changeRequests)
      .set({ status, decidedBy: user.id, decidedAt: new Date(), reason: reason ?? null })
      .where(and(eq(changeRequests.id, id), eq(changeRequests.status, 'pending')))
      .returning();
    if (!cr) throw new ConflictException('Propozycja została już rozpatrzona');
    return cr;
  }

  private async decided(
    user: AuthUser,
    cr: typeof changeRequests.$inferSelect,
    type: 'proposal.accepted' | 'proposal.rejected' | 'proposal.failed',
    extra: Record<string, unknown> = {},
  ) {
    await this.db.transaction(async (tx) => {
      await this.audit.record(tx, {
        type,
        actorId: user.id,
        objectType: cr.objectType,
        objectId: cr.objectId ?? cr.id,
        projectId: cr.projectId,
        data: {
          changeRequestId: cr.id,
          action: cr.action,
          ...(cr.objectKey ? { key: cr.objectKey } : {}),
          summary: cr.summary,
          agentId: cr.agentId,
          ...extra,
        },
      });
      await this.notifications.notify(tx, user.id, [
        {
          recipientId: cr.agentId,
          type: 'proposal_decided',
          objectType: 'proposal',
          objectId: cr.id,
          objectKey: (extra.resultKey as string | undefined) ?? cr.objectKey,
          title: `${type === 'proposal.accepted' ? 'Zaakceptowano' : type === 'proposal.rejected' ? 'Odrzucono' : 'Nie udało się zastosować'}: ${cr.summary}`,
          excerpt: typeof extra.reason === 'string' ? extra.reason : '',
          projectId: cr.projectId,
        },
      ]);
    });
  }

  async accept(user: AuthUser, id: string): Promise<ChangeRequestDto> {
    const cr = await this.claim(user, id, 'accepted');
    const loaded = await this.agentAuth.loadAgent(cr.agentId);
    const fail = async (reason: string) => {
      await this.db
        .update(changeRequests)
        .set({ status: 'failed', reason })
        .where(eq(changeRequests.id, cr.id));
      await this.decided(user, cr, 'proposal.failed', { reason });
      return this.get(user, id);
    };
    if (!loaded) return fail('Agent jest zawieszony albo usunięty');
    const agent: AgentActor = { ...loaded, mode: 'full' };
    const meta = { approvedBy: user.id, changeRequestId: cr.id };
    let resultKey: string | null = cr.objectKey;
    try {
      const p = cr.payload;
      if (cr.objectType === 'task') {
        if (cr.action === 'create') {
          const r = await this.tasks.create(agent, createTaskSchema.parse(p), meta);
          resultKey = 'key' in r ? r.key : null;
        } else if (cr.action === 'update')
          await this.tasks.update(agent, cr.objectKey!, updateTaskSchema.parse(p), meta);
        else await this.tasks.remove(agent, cr.objectKey!, meta);
      } else if (cr.objectType === 'note') {
        if (cr.action === 'create') {
          const r = await this.notes.create(agent, createNoteSchema.parse(p), meta);
          resultKey = 'key' in r ? r.key : null;
        } else if (cr.action === 'update')
          await this.notes.update(agent, cr.objectKey!, updateNoteSchema.parse(p), meta);
        else await this.notes.remove(agent, cr.objectKey!, meta);
      } else if (cr.objectType === 'diagram') {
        if (cr.action === 'create') {
          const r = await this.diagrams.create(agent, createDiagramSchema.parse(p), meta);
          resultKey = 'key' in r ? r.key : null;
        } else if (cr.action === 'delete') await this.diagrams.remove(agent, cr.objectKey!, meta);
        else if (Array.isArray(p.ops) && !p.ops.length)
          await this.diagrams.relayout(agent, cr.objectKey!, {}, meta);
        else if ('ops' in p) await this.diagrams.ops(agent, cr.objectKey!, diagramOpsSchema.parse(p), meta);
        else if ('doc' in p || 'mermaid' in p)
          await this.diagrams.putDoc(agent, cr.objectKey!, putDiagramDocSchema.parse(p), meta);
        else await this.diagrams.update(agent, cr.objectKey!, updateDiagramSchema.parse(p), meta);
      } else if (cr.action === 'create') {
        const r = await this.projectsSvc.create(agent, createProjectSchema.parse(p), meta);
        resultKey = 'key' in r ? r.key : null;
      } else if (cr.action === 'update')
        await this.projectsSvc.update(agent, cr.objectKey!, updateProjectSchema.parse(p), meta);
      else await this.projectsSvc.remove(agent, cr.objectKey!, meta);
    } catch (e) {
      const r = e instanceof HttpException ? e.getResponse() : null;
      const msg =
        r && typeof r === 'object' && 'message' in r && typeof r.message === 'string'
          ? r.message
          : e instanceof HttpException
            ? e.message
            : 'Błąd serwera';
      if (!(e instanceof HttpException)) {
        // Nieoczekiwany błąd: propozycja nie może zostać „zaakceptowana” bez wykonanej zmiany.
        await fail('Błąd serwera podczas wykonywania propozycji').catch(() => undefined);
        throw e;
      }
      return fail(msg);
    }
    await this.db.update(changeRequests).set({ resultKey }).where(eq(changeRequests.id, cr.id));
    await this.decided(user, cr, 'proposal.accepted', { resultKey });
    return this.get(user, id);
  }

  async reject(user: AuthUser, id: string, reason?: string): Promise<ChangeRequestDto> {
    const cr = await this.claim(user, id, 'rejected', reason);
    await this.decided(user, cr, 'proposal.rejected', reason ? { reason } : {});
    return this.get(user, id);
  }

  /** Liczba oczekujących propozycji, które ta osoba może rozpatrzyć (plakietka w menu). */
  async pendingCount(user: AuthUser): Promise<number> {
    if (user.role === 'viewer') return 0;
    const rows = await this.db
      .select({
        agentId: changeRequests.agentId,
        projectId: changeRequests.projectId,
        ownerId: agents.ownerId,
        leadId: projects.leadId,
      })
      .from(changeRequests)
      .innerJoin(agents, eq(agents.id, changeRequests.agentId))
      .leftJoin(projects, eq(projects.id, changeRequests.projectId))
      .where(eq(changeRequests.status, 'pending'));
    if (user.role === 'admin') return rows.length;
    return rows.filter((r) => r.ownerId === user.id || r.leadId === user.id).length;
  }
}
