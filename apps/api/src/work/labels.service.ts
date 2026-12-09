import { type Db, type DbOrTx, labels, projects, taskLabels, tasks } from '@ap/db';
import { LABEL_COLORS, type LabelColor, type LabelDto, type LabelWithCountDto } from '@ap/shared';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, scopeWhere } from './access';
import { isUniqueViolation } from './common';

/** Kolor etykiety wynika z nazwy, więc ta sama etykieta ma ten sam kolor w każdym miejscu. */
export function labelColorFor(name: string): LabelColor {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return LABEL_COLORS[h % LABEL_COLORS.length]!;
}

const dto = (l: { id: string; name: string; color: string }): LabelDto => ({
  id: l.id,
  name: l.name,
  color: l.color as LabelColor,
});

@Injectable()
export class LabelsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** Etykiety o podanych nazwach; brakujące powstają (bez rozróżniania wielkości liter). */
  async ensure(tx: DbOrTx, names: string[], actorId: string): Promise<LabelDto[]> {
    if (!names.length) return [];
    await tx
      .insert(labels)
      .values(names.map((name) => ({ name, color: labelColorFor(name), createdBy: actorId })))
      .onConflictDoNothing();
    const rows = await tx
      .select()
      .from(labels)
      .where(
        inArray(
          sql`lower(${labels.name})`,
          names.map((n) => n.toLowerCase()),
        ),
      );
    return names
      .map((n) => rows.find((r) => r.name.toLowerCase() === n.toLowerCase()))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map(dto);
  }

  async setForTask(tx: DbOrTx, taskId: string, labelIds: string[]): Promise<void> {
    await tx.delete(taskLabels).where(eq(taskLabels.taskId, taskId));
    if (labelIds.length) await tx.insert(taskLabels).values(labelIds.map((labelId) => ({ taskId, labelId })));
  }

  async forTasks(db: DbOrTx, taskIds: string[]): Promise<Map<string, LabelDto[]>> {
    const out = new Map<string, LabelDto[]>();
    if (!taskIds.length) return out;
    const rows = await db
      .select({ taskId: taskLabels.taskId, id: labels.id, name: labels.name, color: labels.color })
      .from(taskLabels)
      .innerJoin(labels, eq(labels.id, taskLabels.labelId))
      .where(inArray(taskLabels.taskId, taskIds))
      .orderBy(asc(labels.name));
    for (const r of rows) {
      const list = out.get(r.taskId) ?? [];
      list.push(dto(r));
      out.set(r.taskId, list);
    }
    return out;
  }

  async list(actor: Actor): Promise<LabelWithCountDto[]> {
    assertCan(actor, 'tasks', 'read');
    const scope = scopeWhere(actor, { projectId: tasks.projectId, leadId: projects.leadId });
    const rows = await this.db
      .select({
        id: labels.id,
        name: labels.name,
        color: labels.color,
        tasks: sql<number>`(count(${tasks.id}) filter (where ${scope ?? sql`true`}))::int`,
      })
      .from(labels)
      .leftJoin(taskLabels, eq(taskLabels.labelId, labels.id))
      .leftJoin(tasks, and(eq(tasks.id, taskLabels.taskId), isNull(tasks.deletedAt)))
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .groupBy(labels.id)
      .orderBy(asc(labels.name));
    // Agent z ograniczonym zakresem widzi tylko etykiety zadań ze swojego zakresu i ich liczby.
    const visible = scope ? rows.filter((r) => r.tasks > 0) : rows;
    return visible.map((r) => ({ ...dto(r), tasks: r.tasks }));
  }

  private async find(id: string) {
    const [l] = await this.db.select().from(labels).where(eq(labels.id, id));
    if (!l) throw new NotFoundException('Nie znaleziono etykiety');
    return l;
  }

  async update(actor: Actor, id: string, input: { name?: string; color?: LabelColor }): Promise<LabelDto> {
    if (actor.kind !== 'user') throw new ForbiddenException('Etykietami zarządzają ludzie');
    assertCan(actor, 'tasks', 'update');
    const cur = await this.find(id);
    try {
      await this.db.transaction(async (tx) => {
        await tx.update(labels).set({ name: input.name, color: input.color }).where(eq(labels.id, id));
        await this.audit.record(tx, {
          type: 'label.updated',
          actorId: actor.id,
          objectType: 'label',
          objectId: id,
          data: { name: [cur.name, input.name ?? cur.name], color: input.color },
        });
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`Etykieta „${input.name}” już istnieje`);
      throw e;
    }
    return dto(await this.find(id));
  }

  async remove(actor: Actor, id: string): Promise<void> {
    if (actor.kind !== 'user' || actor.role !== 'admin')
      throw new ForbiddenException('Etykietę usuwa administrator');
    const cur = await this.find(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(labels).where(eq(labels.id, id));
      await this.audit.record(tx, {
        type: 'label.deleted',
        actorId: actor.id,
        objectType: 'label',
        objectId: id,
        data: { name: cur.name },
      });
    });
  }
}
