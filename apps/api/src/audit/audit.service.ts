import { type DbOrTx, events } from '@ap/db';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

export interface AuditEvent {
  type: string;
  actorId: string | null;
  objectType: string;
  objectId: string;
  /** Projekt obiektu: pozwala filtrować feed zdarzeń po zakresie agenta. */
  projectId?: string | null;
  data?: Record<string, unknown>;
}

/** Stała blokady doradczej serializującej zapis zdarzeń (outbox). */
const EVENTS_LOCK = 72_000_401;
/** Kanał LISTEN/NOTIFY budzący dispatcher; powiadomienie dochodzi dopiero po commicie. */
export const EVENTS_CHANNEL = 'ap_events';

/**
 * Zapis do dziennika zdarzeń, który jest też outboxem (ADR-004, ADR-010). Wywoływany w tej samej
 * transakcji co zmiana danych. Blokada transakcyjna sprawia, że numery seq są nadawane w kolejności
 * commitów: czytelnik z kursorem (dispatcher, GET /events?after=) nie przeskoczy zdarzenia, które
 * zatwierdzi się później z niższym numerem.
 */
@Injectable()
export class AuditService {
  async record(tx: DbOrTx, e: AuditEvent): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(${EVENTS_LOCK})`);
    await tx.insert(events).values({ ...e, projectId: e.projectId ?? null, data: e.data ?? {} });
    await tx.execute(sql`select pg_notify(${EVENTS_CHANNEL}, '')`);
  }
}
