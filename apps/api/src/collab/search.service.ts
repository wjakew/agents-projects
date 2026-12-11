import { type Db, type DbOrTx, diagrams, notes, projects, tasks } from '@ap/db';
import { type SearchResultDto, TASK_STATUS_LABELS } from '@ap/shared';
import { Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { scopeWhere } from '../work/access';
import { likeEscape } from '../work/common';
import { excerpt } from '../work/notes.service';

const canRead = (a: Actor, r: 'projects' | 'tasks' | 'notes' | 'diagrams') =>
  a.kind === 'user' || !!a.permissions[r]?.includes('read');

/**
 * Globalne wyszukiwanie (ADR-005): pełnotekstowe po tytule i treści (tsvector, konfiguracja
 * „simple”, dopasowanie prefiksów słów), trigramy na tytułach dla literówek i dokładny klucz.
 * Wyniki są ograniczone do zakresu aktora, jak każda lista.
 */
@Injectable()
export class SearchService {
  constructor(@InjectDb() private readonly db: Db) {}

  async search(actor: Actor, q: string, limit: number): Promise<SearchResultDto[]> {
    // Próg podobieństwa słowa dla operatora <% (z indeksem trigramowym); domyślne 0.6 nie łapie literówek.
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`set local pg_trgm.word_similarity_threshold = 0.35`);
      return this.run(tx, actor, q, limit);
    });
  }

  private async run(db: DbOrTx, actor: Actor, q: string, limit: number): Promise<SearchResultDto[]> {
    const tokens = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
    if (!tokens.length) return [];
    const tsq = sql`to_tsquery('simple', ${tokens.map((t) => `${t}:*`).join(' & ')})`;
    const exactKey = q.trim().toUpperCase();
    type Hit = SearchResultDto & { rank: number };
    const hits: Hit[] = [];

    if (canRead(actor, 'tasks')) {
      const rank = sql<number>`ts_rank(${tasks.search}, ${tsq}) + word_similarity(${q}, ${tasks.title}) + case when ${tasks.key} = ${exactKey} then 10 else 0 end`;
      const rows = await db
        .select({
          key: tasks.key,
          title: tasks.title,
          status: tasks.status,
          projectKey: projects.key,
          projectName: projects.name,
          rank,
        })
        .from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(
          and(
            isNull(tasks.deletedAt),
            isNull(projects.deletedAt),
            scopeWhere(actor, { projectId: tasks.projectId, leadId: projects.leadId }),
            or(
              sql`${tasks.search} @@ ${tsq}`,
              sql`${q} <% ${tasks.title}`,
              ilike(tasks.key, `${likeEscape(q).slice(1)}`),
            ),
          ),
        )
        .orderBy(desc(rank))
        .limit(limit);
      for (const r of rows)
        hits.push({
          type: 'task',
          key: r.key,
          title: r.title,
          subtitle: [r.projectName ?? 'Bez projektu', TASK_STATUS_LABELS[r.status]].join(' · '),
          project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
          rank: Number(r.rank),
        });
    }

    if (canRead(actor, 'notes')) {
      const rank = sql<number>`ts_rank(${notes.search}, ${tsq}) + word_similarity(${q}, ${notes.title}) + case when ${notes.key} = ${exactKey} then 10 else 0 end`;
      const rows = await db
        .select({
          key: notes.key,
          title: notes.title,
          body: notes.bodyMd,
          projectKey: projects.key,
          projectName: projects.name,
          rank,
        })
        .from(notes)
        .leftJoin(projects, eq(projects.id, notes.projectId))
        .where(
          and(
            isNull(notes.deletedAt),
            isNull(projects.deletedAt),
            scopeWhere(actor, { projectId: notes.projectId, leadId: projects.leadId }),
            or(sql`${notes.search} @@ ${tsq}`, sql`${q} <% ${notes.title}`, eq(notes.key, exactKey)),
          ),
        )
        .orderBy(desc(rank))
        .limit(limit);
      for (const r of rows)
        hits.push({
          type: 'note',
          key: r.key,
          title: r.title,
          subtitle: [r.projectName ?? 'Bez projektu', excerpt(r.body, 80)].filter(Boolean).join(' · '),
          project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
          rank: Number(r.rank),
        });
    }

    if (canRead(actor, 'diagrams')) {
      const rank = sql<number>`ts_rank(${diagrams.search}, ${tsq}) + word_similarity(${q}, ${diagrams.title}) + case when ${diagrams.key} = ${exactKey} then 10 else 0 end`;
      const rows = await db
        .select({
          key: diagrams.key,
          title: diagrams.title,
          nodes: diagrams.nodeCount,
          projectKey: projects.key,
          projectName: projects.name,
          rank,
        })
        .from(diagrams)
        .leftJoin(projects, eq(projects.id, diagrams.projectId))
        .where(
          and(
            isNull(diagrams.deletedAt),
            isNull(projects.deletedAt),
            scopeWhere(actor, { projectId: diagrams.projectId, leadId: projects.leadId }),
            or(sql`${diagrams.search} @@ ${tsq}`, sql`${q} <% ${diagrams.title}`, eq(diagrams.key, exactKey)),
          ),
        )
        .orderBy(desc(rank))
        .limit(limit);
      for (const r of rows)
        hits.push({
          type: 'diagram',
          key: r.key,
          title: r.title,
          subtitle: [r.projectName ?? 'Bez projektu', `Diagram · ${r.nodes} el.`].join(' · '),
          project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
          rank: Number(r.rank),
        });
    }

    if (canRead(actor, 'projects')) {
      const scope: SQL | undefined = scopeWhere(actor, { projectId: projects.id, leadId: projects.leadId });
      const rank = sql<number>`word_similarity(${q}, ${projects.name}) + case when ${projects.key} = ${exactKey} then 10 else 0.5 end`;
      const rows = await db
        .select({ key: projects.key, name: projects.name, status: projects.status, rank })
        .from(projects)
        .where(
          and(
            isNull(projects.deletedAt),
            scope,
            or(
              ilike(projects.name, likeEscape(q)),
              ilike(projects.key, `${likeEscape(q).slice(1)}`),
              sql`${q} <% ${projects.name}`,
            ),
          ),
        )
        .orderBy(desc(rank))
        .limit(limit);
      for (const r of rows)
        hits.push({
          type: 'project',
          key: r.key,
          title: r.name,
          subtitle: r.status === 'archived' ? 'Projekt · zarchiwizowany' : 'Projekt',
          project: { key: r.key, name: r.name },
          rank: Number(r.rank) + 0.2,
        });
    }

    return hits
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit)
      .map(({ rank: _r, ...h }) => h);
  }
}
