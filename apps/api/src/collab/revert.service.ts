import { agents, comments, type Db, events, principals, projects } from '@ap/db';
import type { RevertResultDto } from '@ap/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan } from '../work/access';
import { DiagramsService } from '../work/diagrams.service';
import { type DraftObject, DraftsService, same } from '../work/drafts.service';
import { NotesService } from '../work/notes.service';
import { ProjectsService } from '../work/projects.service';
import { RevisionsService } from '../work/revisions.service';
import { TasksService } from '../work/tasks.service';

/** Pola, które zdarzenie zapisuje jako [przed, po] i które można przywrócić. */
const DIFF_FIELDS: Record<DraftObject, string[]> = {
  task: ['title', 'status', 'priority', 'assigneeId', 'dueDate', 'labels', 'parentKey'],
  note: ['title', 'projectKey'],
  diagram: ['title', 'projectKey'],
  project: ['name', 'status', 'leadId'],
};
const CONTENT_FIELD: Record<DraftObject, string> = {
  task: 'description',
  note: 'body',
  diagram: 'doc',
  project: 'description',
};
const FIELD_NAMES: Record<string, string> = {
  title: 'tytuł',
  name: 'nazwa',
  status: 'status',
  priority: 'priorytet',
  assigneeId: 'osoba',
  leadId: 'lider',
  dueDate: 'termin',
  labels: 'etykiety',
  parentKey: 'zadanie nadrzędne',
  description: 'opis',
  body: 'treść',
  doc: 'diagram',
  pinned: 'przypięcie',
  projectKey: 'projekt',
  members: 'członkowie',
};

/**
 * Cofnięcie zmiany agenta jednym kliknięciem. Przywraca tylko pola, których od tamtej pory nikt
 * nie zmienił (inaczej pomija je i mówi które); utworzony obiekt trafia do kosza, komentarz znika.
 * Cofnięcie to zwykła zmiana człowieka z polem revertOf w zdarzeniu, więc też jest w historii.
 */
@Injectable()
export class RevertService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly drafts: DraftsService,
    private readonly revisions: RevisionsService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly projectsSvc: ProjectsService,
    private readonly diagrams: DiagramsService,
  ) {}

  /** Administrator, właściciel agenta, który wykonał zmianę, albo lider projektu. */
  private async supervises(user: AuthUser, ev: typeof events.$inferSelect): Promise<boolean> {
    if (user.role === 'admin') return true;
    if (ev.actorId) {
      const [a] = await this.db
        .select({ ownerId: agents.ownerId })
        .from(agents)
        .where(eq(agents.id, ev.actorId));
      if (a?.ownerId === user.id) return true;
    }
    if (ev.projectId) {
      const [p] = await this.db
        .select({ leadId: projects.leadId })
        .from(projects)
        .where(eq(projects.id, ev.projectId));
      if (p?.leadId === user.id) return true;
    }
    return false;
  }

  /** Czy po zdarzeniu ktoś inny niż agent zmieniał ten obiekt. */
  private async humanTouched(objectId: string | null, seq: number): Promise<boolean> {
    if (!objectId) return false;
    const [r] = await this.db
      .select({ seq: events.seq })
      .from(events)
      .innerJoin(principals, eq(principals.id, events.actorId))
      .where(
        and(
          eq(events.objectId, objectId),
          sql`${events.seq} > ${seq}`,
          sql`${principals.kind} <> 'agent'`,
          // Samo cofanie innych zmian agenta nie jest pracą ludzi na tym obiekcie.
          sql`${events.data} ->> 'revertOf' is null`,
        ),
      )
      .limit(1);
    return !!r;
  }

  async revert(user: AuthUser, seq: number): Promise<RevertResultDto> {
    if (user.role === 'viewer') throw new ForbiddenException('Rola Viewer ma dostęp tylko do podglądu');
    const [e] = await this.db
      .select({ ev: events, kind: principals.kind })
      .from(events)
      .leftJoin(principals, eq(principals.id, events.actorId))
      .where(eq(events.seq, seq));
    if (!e) throw new NotFoundException('Nie znaleziono zdarzenia');
    if (e.kind !== 'agent')
      throw new BadRequestException('Cofnąć jednym kliknięciem można tylko zmianę agenta');
    const [done] = await this.db
      .select({ seq: events.seq })
      .from(events)
      .where(sql`(${events.data} ->> 'revertOf')::bigint = ${seq}`)
      .limit(1);
    if (done) throw new ConflictException('Ta zmiana została już cofnięta');

    const ev = e.ev;
    const type = ev.objectType as DraftObject;
    const key = typeof ev.data.key === 'string' ? ev.data.key : null;
    const meta = { revertOf: seq };
    if (!['task', 'note', 'project', 'diagram'].includes(type) || !key)
      throw new BadRequestException('Tej zmiany nie można cofnąć');

    // Utworzony obiekt: do kosza. Projekt albo obiekt zmieniony później przez ludzi może usunąć
    // tylko nadzorca agenta (administrator, właściciel agenta, lider projektu), jak przy zwykłym usuwaniu.
    if (ev.type === `${type}.created`) {
      if (
        (type === 'project' || (await this.humanTouched(ev.objectId, seq))) &&
        !(await this.supervises(user, ev))
      )
        throw new ForbiddenException(
          type === 'project'
            ? 'Projekt utworzony przez agenta usuwa właściciel agenta, lider projektu albo administrator'
            : 'Po agencie zmieniali to ludzie: cofnąć może właściciel agenta, lider projektu albo administrator',
        );
      const svc =
        type === 'task'
          ? this.tasks
          : type === 'note'
            ? this.notes
            : type === 'diagram'
              ? this.diagrams
              : this.projectsSvc;
      await svc.remove(user, key, meta);
      return { objectType: type, objectKey: key, message: `Przeniesiono ${key} do kosza` };
    }

    // Komentarz agenta: usunięcie.
    if (ev.type === 'comment.created' && typeof ev.data.commentId === 'string') {
      assertCan(user, type === 'task' ? 'tasks' : type === 'note' ? 'notes' : 'diagrams', 'update');
      if (!(await this.supervises(user, ev)))
        throw new ForbiddenException(
          'Komentarz agenta usuwa właściciel agenta, lider projektu albo administrator',
        );
      await this.db.transaction(async (tx) => {
        const [c] = await tx
          .update(comments)
          .set({ deletedAt: new Date() })
          .where(and(eq(comments.id, ev.data.commentId as string), isNull(comments.deletedAt)))
          .returning({ id: comments.id });
        if (!c) throw new ConflictException('Komentarz został już usunięty');
        await this.audit.record(tx, {
          type: 'comment.deleted',
          actorId: user.id,
          objectType: type,
          objectId: ev.objectId,
          projectId: ev.projectId,
          data: { key, commentId: c.id, ...meta },
        });
      });
      return { objectType: type, objectKey: key, message: `Usunięto komentarz agenta w ${key}` };
    }

    if (![`${type}.updated`, 'task.status_changed', 'task.assigned'].includes(ev.type))
      throw new BadRequestException('Tej zmiany nie można cofnąć');

    const current = await this.drafts.currentValues(type, ev.objectId);
    if (!current) throw new NotFoundException(`Nie znaleziono ${key} (może jest w koszu)`);
    const input: Record<string, unknown> = {};
    const skipped: string[] = [];
    for (const f of DIFF_FIELDS[type]) {
      const d = ev.data[f];
      if (!Array.isArray(d) || d.length !== 2) continue;
      if (same(current[f], d[1])) input[f] = d[0];
      else skipped.push(FIELD_NAMES[f] ?? f);
    }
    if (type === 'note' && typeof ev.data.pinned === 'boolean') {
      if (current.pinned === ev.data.pinned) input.pinned = !ev.data.pinned;
      else skipped.push(FIELD_NAMES.pinned!);
    }
    const contentField = CONTENT_FIELD[type];
    if (ev.data[contentField] === true) {
      const around = await this.revisions.aroundEvent(type, ev.objectId, seq);
      if (around && current[contentField] === around.after.content)
        input[contentField] = around.before.content;
      else skipped.push(FIELD_NAMES[contentField]!);
    }
    if (ev.data.members === true) skipped.push(FIELD_NAMES.members!);

    if (!Object.keys(input).length)
      throw new ConflictException(
        `Nie można cofnąć: ${skipped.join(', ') || 'brak pól'} zmieniono od tamtej pory`,
      );
    if (type === 'task') await this.tasks.update(user, key, input, meta);
    else if (type === 'note') await this.notes.update(user, key, input, meta);
    else if (type === 'diagram') {
      const { doc, ...rest } = input;
      if (Object.keys(rest).length) await this.diagrams.update(user, key, rest, meta);
      if (typeof doc === 'string')
        await this.diagrams.putDoc(
          user,
          key,
          { baseVersion: Number(current.version), doc: JSON.parse(doc), layout: 'none' },
          meta,
        );
    } else await this.projectsSvc.update(user, key, input, meta);
    return {
      objectType: type,
      objectKey: key,
      message: skipped.length
        ? `Cofnięto zmianę w ${key}; pominięto zmienione od tamtej pory: ${skipped.join(', ')}`
        : `Cofnięto zmianę w ${key}`,
    };
  }
}
