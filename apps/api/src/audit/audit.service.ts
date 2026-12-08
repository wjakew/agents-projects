import { type DbOrTx, events } from '@ap/db';
import { Injectable } from '@nestjs/common';

export interface AuditEvent {
  type: string;
  actorId: string | null;
  objectType: string;
  objectId: string;
  /** Projekt obiektu: pozwala filtrować feed zdarzeń po zakresie agenta. */
  projectId?: string | null;
  data?: Record<string, unknown>;
}

/** Zapis do dziennika zdarzeń. Wywoływany w tej samej transakcji co zmiana danych. */
@Injectable()
export class AuditService {
  async record(tx: DbOrTx, e: AuditEvent): Promise<void> {
    await tx.insert(events).values({ ...e, projectId: e.projectId ?? null, data: e.data ?? {} });
  }
}
