import { artifacts, attachments, type Db, diagrams, notes, principals, projects, tasks } from '@ap/db';
import { TRASH_RETENTION_DAYS, type TrashItemDto, type TrashType } from '@ap/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, type Column, eq, gt, isNotNull } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCanDelete } from './access';
import { AttachmentsService } from './attachments.service';
import { asRef, iso, pref } from './common';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Kosz: obiekty usunięte w ciągu ostatnich 30 dni. Trwałe czyszczenie starszych
 * wykona worker w fazie 4; do tego czasu są tylko ukryte.
 */
const TRASH_RESOURCE = {
  project: 'projects',
  task: 'tasks',
  note: 'notes',
  diagram: 'diagrams',
  artifact: 'artifacts',
  attachment: 'files',
} as const;

@Injectable()
export class TrashService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly files: AttachmentsService,
  ) {}

  async list(): Promise<TrashItemDto[]> {
    const since = new Date(Date.now() - TRASH_RETENTION_DAYS * DAY);
    const recent = (c: Column) => and(isNotNull(c), gt(c, since));
    const by = pref(principals);
    const [p, t, n, d, ar, a] = await Promise.all([
      this.db
        .select({
          id: projects.id,
          key: projects.key,
          title: projects.name,
          deletedAt: projects.deletedAt,
          by,
        })
        .from(projects)
        .leftJoin(principals, eq(principals.id, projects.deletedBy))
        .where(recent(projects.deletedAt)),
      this.db
        .select({ id: tasks.id, key: tasks.key, title: tasks.title, deletedAt: tasks.deletedAt, by })
        .from(tasks)
        .leftJoin(principals, eq(principals.id, tasks.deletedBy))
        .where(recent(tasks.deletedAt)),
      this.db
        .select({ id: notes.id, key: notes.key, title: notes.title, deletedAt: notes.deletedAt, by })
        .from(notes)
        .leftJoin(principals, eq(principals.id, notes.deletedBy))
        .where(recent(notes.deletedAt)),
      this.db
        .select({
          id: diagrams.id,
          key: diagrams.key,
          title: diagrams.title,
          deletedAt: diagrams.deletedAt,
          by,
        })
        .from(diagrams)
        .leftJoin(principals, eq(principals.id, diagrams.deletedBy))
        .where(recent(diagrams.deletedAt)),
      this.db
        .select({
          id: artifacts.id,
          key: artifacts.key,
          title: artifacts.title,
          deletedAt: artifacts.deletedAt,
          by,
        })
        .from(artifacts)
        .leftJoin(principals, eq(principals.id, artifacts.deletedBy))
        .where(recent(artifacts.deletedAt)),
      this.db
        .select({
          id: attachments.id,
          key: attachments.ownerType,
          title: attachments.fileName,
          deletedAt: attachments.deletedAt,
          by,
        })
        .from(attachments)
        .leftJoin(principals, eq(principals.id, attachments.deletedBy))
        .where(recent(attachments.deletedAt)),
    ]);
    const map = (
      type: TrashType,
      rows: {
        id: string;
        key: string | null;
        title: string;
        deletedAt: Date | null;
        by: TrashItemDto['deletedBy'];
      }[],
    ) =>
      rows.map(
        (r): TrashItemDto => ({
          type,
          id: r.id,
          key: type === 'attachment' ? null : r.key,
          title: r.title,
          deletedAt: iso(r.deletedAt!),
          deletedBy: asRef(r.by),
          purgeAt: iso(new Date(r.deletedAt!.getTime() + TRASH_RETENTION_DAYS * DAY)),
        }),
      );
    return [
      ...map('project', p),
      ...map('task', t),
      ...map('note', n),
      ...map('diagram', d),
      ...map('artifact', ar),
      ...map('attachment', a),
    ].sort((x, y) => y.deletedAt.localeCompare(x.deletedAt));
  }

  async restore(user: AuthUser, type: TrashType, id: string): Promise<void> {
    const t = {
      project: projects,
      task: tasks,
      note: notes,
      diagram: diagrams,
      artifact: artifacts,
      attachment: attachments,
    }[type];
    if (!t) throw new NotFoundException('Nieznany typ obiektu');
    let owner: {
      createdBy: string | null;
      leadId: string | null;
      projectId: string | null;
      projectDeleted?: boolean;
    };
    if (type === 'project') {
      const [r] = await this.db
        .select()
        .from(projects)
        .where(and(eq(projects.id, id), isNotNull(projects.deletedAt)));
      if (!r) throw new NotFoundException('Nie ma tego obiektu w koszu');
      owner = { createdBy: r.createdBy, leadId: r.leadId, projectId: r.id };
    } else if (type === 'attachment') {
      const [r] = await this.db
        .select()
        .from(attachments)
        .where(and(eq(attachments.id, id), isNotNull(attachments.deletedAt)));
      if (!r) throw new NotFoundException('Nie ma tego obiektu w koszu');
      owner = { createdBy: r.uploadedBy, ...(await this.files.ownerScope(r.ownerType, r.ownerId)) };
    } else {
      const tbl =
        type === 'task' ? tasks : type === 'note' ? notes : type === 'artifact' ? artifacts : diagrams;
      const [r] = await this.db
        .select({
          createdBy: tbl.createdBy,
          projectId: tbl.projectId,
          leadId: projects.leadId,
          projectDeletedAt: projects.deletedAt,
        })
        .from(tbl)
        .leftJoin(projects, eq(projects.id, tbl.projectId))
        .where(and(eq(tbl.id, id), isNotNull(tbl.deletedAt)));
      if (!r) throw new NotFoundException('Nie ma tego obiektu w koszu');
      owner = {
        createdBy: r.createdBy,
        leadId: r.leadId,
        projectId: r.projectId,
        projectDeleted: !!r.projectDeletedAt,
      };
    }
    assertCanDelete(user, TRASH_RESOURCE[type], owner);
    if (owner.projectDeleted)
      throw new ConflictException('Najpierw przywróć projekt, do którego należy ten obiekt');
    await this.db.transaction(async (tx) => {
      await tx.update(t).set({ deletedAt: null, deletedBy: null }).where(eq(t.id, id));
      await this.audit.record(tx, {
        type: `${type}.restored`,
        actorId: user.id,
        objectType: type,
        objectId: id,
        projectId: owner.projectId,
      });
    });
  }
}
