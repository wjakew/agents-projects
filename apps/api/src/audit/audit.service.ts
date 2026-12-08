import { type DbOrTx, events } from '@ap/db';
import { Injectable } from '@nestjs/common';

export interface AuditEvent {
  type: string;
  actorId: string | null;
  objectType: string;
  objectId: string;
  data?: Record<string, unknown>;
}

/** Zapis do dziennika zdarzeń. Wywoływany w tej samej transakcji co zmiana danych. */
@Injectable()
export class AuditService {
  async record(tx: DbOrTx, e: AuditEvent): Promise<void> {
    await tx.insert(events).values({ ...e, data: e.data ?? {} });
  }
}
