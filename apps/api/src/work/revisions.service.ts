import { type Db, type DbOrTx, events, principals, revisions } from '@ap/db';
import type { RevisionDto, RevisionObject } from '@ap/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { InjectDb } from '../db/db.module';
import { asRef, iso, pref } from './common';

export interface RevisionInput {
  objectType: RevisionObject;
  objectId: string;
  title: string;
  content: string;
  actorId: string | null;
  eventSeq: number | null;
  /** Stan sprzed zmiany: zapisany jako wersja bazowa, jeśli obiekt nie ma jeszcze historii. */
  before?: { title: string; content: string; actorId: string | null; at: Date };
  /**
   * Sesja edycji (ms): gdy najnowsza wersja jest tego samego autora i nie starsza niż tyle,
   * zostaje zaktualizowana zamiast dopisania nowej (autozapis edytora nie zalewa historii).
   */
  sessionMs?: number;
}

/**
 * Historia wersji tytułu i treści (opis zadania i projektu, treść notatki). Każda wersja to stan
 * po zmianie, więc najnowsza wersja to stan bieżący. Obiekty sprzed fazy 5 dostają wersję bazową
 * przy pierwszej zmianie.
 */
@Injectable()
export class RevisionsService {
  constructor(@InjectDb() private readonly db: Db) {}

  async record(tx: DbOrTx, r: RevisionInput): Promise<void> {
    if (r.before) {
      const [has] = await tx
        .select({ id: revisions.id })
        .from(revisions)
        .where(and(eq(revisions.objectType, r.objectType), eq(revisions.objectId, r.objectId)))
        .limit(1);
      if (!has)
        await tx.insert(revisions).values({
          objectType: r.objectType,
          objectId: r.objectId,
          title: r.before.title,
          content: r.before.content,
          actorId: r.before.actorId,
          eventSeq: null,
          createdAt: r.before.at,
        });
    }
    if (r.sessionMs && r.actorId) {
      // Łączymy tylko ze zwykłą edycją: utworzenie, przywrócenie i cofnięcie zostają osobnymi wersjami.
      const [last] = await tx
        .select({
          id: revisions.id,
          actorId: revisions.actorId,
          createdAt: revisions.createdAt,
          type: events.type,
          special: sql<boolean>`(${events.data} ->> 'restoredFrom') is not null or (${events.data} ->> 'revertOf') is not null`,
        })
        .from(revisions)
        .leftJoin(events, eq(events.seq, revisions.eventSeq))
        .where(and(eq(revisions.objectType, r.objectType), eq(revisions.objectId, r.objectId)))
        .orderBy(desc(revisions.id))
        .limit(1);
      if (
        last &&
        last.actorId === r.actorId &&
        last.type?.endsWith('.updated') &&
        !last.special &&
        Date.now() - last.createdAt.getTime() < r.sessionMs
      ) {
        await tx
          .update(revisions)
          .set({ title: r.title, content: r.content, eventSeq: r.eventSeq, createdAt: new Date() })
          .where(eq(revisions.id, last.id));
        return;
      }
    }
    await tx.insert(revisions).values({
      objectType: r.objectType,
      objectId: r.objectId,
      title: r.title,
      content: r.content,
      actorId: r.actorId,
      eventSeq: r.eventSeq,
    });
  }

  async list(objectType: RevisionObject, objectId: string): Promise<RevisionDto[]> {
    const rows = await this.db
      .select({
        id: revisions.id,
        title: revisions.title,
        content: revisions.content,
        createdAt: revisions.createdAt,
        eventSeq: revisions.eventSeq,
        actor: pref(principals),
      })
      .from(revisions)
      .leftJoin(principals, eq(principals.id, revisions.actorId))
      .where(and(eq(revisions.objectType, objectType), eq(revisions.objectId, objectId)))
      .orderBy(desc(revisions.id))
      .limit(100);
    return rows.map((r, i) => ({
      id: r.id,
      title: r.title,
      content: r.content,
      actor: asRef(r.actor),
      createdAt: iso(r.createdAt),
      eventSeq: r.eventSeq,
      current: i === 0,
    }));
  }

  async get(objectType: RevisionObject, objectId: string, id: number) {
    const [r] = await this.db
      .select()
      .from(revisions)
      .where(
        and(eq(revisions.id, id), eq(revisions.objectType, objectType), eq(revisions.objectId, objectId)),
      );
    if (!r) throw new NotFoundException('Nie znaleziono wersji');
    return r;
  }

  /** Wersja utworzona przez zdarzenie i wersja tuż przed nią (do cofnięcia zmiany). */
  async aroundEvent(objectType: RevisionObject, objectId: string, seq: number) {
    const [after] = await this.db
      .select()
      .from(revisions)
      .where(
        and(
          eq(revisions.objectType, objectType),
          eq(revisions.objectId, objectId),
          eq(revisions.eventSeq, seq),
        ),
      )
      .limit(1);
    if (!after) return null;
    const [before] = await this.db
      .select()
      .from(revisions)
      .where(
        and(
          eq(revisions.objectType, objectType),
          eq(revisions.objectId, objectId),
          lt(revisions.id, after.id),
        ),
      )
      .orderBy(desc(revisions.id))
      .limit(1);
    return before ? { before, after } : null;
  }
}
