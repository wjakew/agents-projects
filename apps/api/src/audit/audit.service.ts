import { type DbOrTx, events } from '@ap/db';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { requestContext } from '../common/request-context';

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
  /** Zwraca numer zdarzenia (seq), np. do powiązania z wersją treści. */
  async record(tx: DbOrTx, e: AuditEvent): Promise<number> {
    await tx.execute(sql`select pg_advisory_xact_lock(${EVENTS_LOCK})`);
    // Zmiana z aplikacji mobilnej: zdarzenie wie, z którego urządzenia przyszła (ADR-022).
    const ctx = requestContext.getStore();
    const m = ctx?.mobile;
    let data =
      m && e.actorId === m.userId
        ? { ...e.data, via: 'mobile', deviceId: m.deviceId, appVersion: m.appVersion }
        : (e.data ?? {});
    // Agent AI w imieniu osoby (ADR-029): autor zdarzenia to Agent AI, osoba w onBehalfOf.
    const a = ctx?.assistant;
    if (a && e.actorId === a.userId) {
      data = { ...data, via: 'assistant', onBehalfOf: a.userId, runId: a.runId };
      e = { ...e, actorId: a.assistantId };
    }
    const [r] = await tx
      .insert(events)
      .values({ ...e, projectId: e.projectId ?? null, data })
      .returning({ seq: events.seq });
    await tx.execute(sql`select pg_notify(${EVENTS_CHANNEL}, '')`);
    return r!.seq;
  }
}
