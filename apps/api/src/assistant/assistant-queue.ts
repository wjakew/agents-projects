import { agents, assistantRuns, type DbOrTx } from '@ap/db';
import { eq, sql } from 'drizzle-orm';

/** Kanał LISTEN/NOTIFY budzący wykonawcę przebiegów Agenta AI; dochodzi dopiero po commicie. */
export const ASSISTANT_CHANNEL = 'ap_assistant';

export type NewAssistantRun = typeof assistantRuns.$inferInsert;

/**
 * Przebieg w kolejce: wiersz w tej samej transakcji co wiadomość albo wzmianka (outbox), worker
 * odbiera go po commicie. Zgubione NOTIFY nadrabia okresowe sprawdzanie kolejki.
 */
export async function enqueueAssistantRun(tx: DbOrTx, run: NewAssistantRun): Promise<string> {
  const [r] = await tx
    .insert(assistantRuns)
    .values({ ...run, status: 'queued' })
    .returning({ id: assistantRuns.id });
  await tx.execute(sql`select pg_notify(${ASSISTANT_CHANNEL}, ${r!.id})`);
  return r!.id;
}

let cached: { at: number; id: string | null } | null = null;
const CACHE_MS = 30_000;

/** Id wbudowanego Agenta AI (principal); null, dopóki administrator go nie skonfigurował. */
export async function builtinAssistantId(db: DbOrTx): Promise<string | null> {
  if (cached && (cached.id || Date.now() - cached.at < CACHE_MS)) return cached.id;
  const [r] = await db.select({ id: agents.id }).from(agents).where(eq(agents.builtin, true)).limit(1);
  cached = { at: Date.now(), id: r?.id ?? null };
  return cached.id;
}

/** Po utworzeniu Agenta AI (albo w testach po wyczyszczeniu bazy). */
export function resetBuiltinAssistantCache() {
  cached = null;
}
