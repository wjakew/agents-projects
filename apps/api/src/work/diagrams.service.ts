import { changeRequests, type Db, type DbOrTx, diagrams, notes, principals, projects, tasks } from '@ap/db';
import {
  applyDiagramOps,
  type CreateDiagramInput,
  canonicalJson,
  DIAGRAM_LIMITS,
  type DiagramChanges,
  type DiagramDoc,
  type DiagramDto,
  type DiagramLayoutInput,
  type DiagramLayoutMode,
  type DiagramListItemDto,
  type DiagramListQuery,
  type DiagramOp,
  DiagramOpError,
  type DiagramOpsInput,
  type DiagramPreviewDto,
  type DiagramProposalPreviewDto,
  type DiagramRefDto,
  type DiagramWriteDto,
  describeDiagramChanges,
  diagramDiffView,
  diagramDocSchema,
  diagramLabelsText,
  diagramOpsSchema,
  diffDiagrams,
  emptyDiagram,
  isDiagramChangeEmpty,
  MermaidError,
  type PreviewDiagramInput,
  type PutDiagramDocInput,
  parseMermaid,
  putDiagramDocSchema,
  type RevisionDto,
  toMermaid,
  type UpdateDiagramInput,
} from '@ap/shared';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, ilike, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service';
import type { Actor } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { assertCan, assertCanDelete, assertInScope, inScope, scopeWhere } from './access';
import { asRef, iso, likeEscape, nextNumber, pref } from './common';
import { layoutDiagram } from './diagram-layout';
import { describeOps } from './diagram-ops';
import { renderDiagramSvg } from './diagram-svg';
import { DraftsService, isDraft, isProposed, type Maybe } from './drafts.service';
import { ProjectsService } from './projects.service';
import { RevisionsService } from './revisions.service';
import type { ChangeMeta } from './tasks.service';

const creator = alias(principals, 'creator');
const updater = alias(principals, 'updater');

/** Najwyżej tyle identyfikatorów każdego rodzaju w zdarzeniu (reszta jako licznik). */
const EVENT_IDS = 50;
/** Zmiany do zdarzenia: identyfikatory przycięte, żeby zdarzenie nie rosło z diagramem. */
function changesForEvent(c: DiagramChanges) {
  const cut = (xs: string[]) =>
    xs.length > EVENT_IDS ? [...xs.slice(0, EVENT_IDS), `+${xs.length - EVENT_IDS}`] : xs;
  return {
    nodes: { added: cut(c.nodes.added), changed: cut(c.nodes.changed), removed: cut(c.nodes.removed) },
    edges: { added: cut(c.edges.added), changed: cut(c.edges.changed), removed: cut(c.edges.removed) },
  };
}

/** Edycje człowieka w tym oknie trafiają do jednej wersji w historii. */
const REVISION_SESSION_MS = 10 * 60_000;

type Row = Awaited<ReturnType<DiagramsService['row']>>;

/**
 * Diagramy (ADR-017). Dokument JSON w kolumnie jsonb z licznikiem wersji: zmiany przez operacje
 * (agenci), zapis całości z baseVersion (edytor, import), układ ELK w API. Każda zmiana dokumentu
 * podnosi wersję, zapisuje zdarzenie i wersję w historii w tej samej transakcji.
 */
@Injectable()
export class DiagramsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly projectsSvc: ProjectsService,
    private readonly revisions: RevisionsService,
    private readonly drafts: DraftsService,
  ) {}

  private select(db: DbOrTx = this.db) {
    return db
      .select({
        id: diagrams.id,
        key: diagrams.key,
        title: diagrams.title,
        description: diagrams.description,
        doc: diagrams.doc,
        version: diagrams.version,
        nodeCount: diagrams.nodeCount,
        edgeCount: diagrams.edgeCount,
        pinned: diagrams.pinned,
        createdAt: diagrams.createdAt,
        updatedAt: diagrams.updatedAt,
        createdById: diagrams.createdBy,
        updatedById: diagrams.updatedBy,
        projectId: diagrams.projectId,
        projectKey: projects.key,
        projectName: projects.name,
        leadId: projects.leadId,
        createdBy: pref(creator),
        updatedBy: pref(updater),
      })
      .from(diagrams)
      .leftJoin(projects, eq(projects.id, diagrams.projectId))
      .leftJoin(creator, eq(creator.id, diagrams.createdBy))
      .leftJoin(updater, eq(updater.id, diagrams.updatedBy))
      .$dynamic();
  }

  private visible(): SQL {
    return and(isNull(diagrams.deletedAt), isNull(projects.deletedAt))!;
  }

  async list(actor: Actor, q: DiagramListQuery): Promise<DiagramListItemDto[]> {
    assertCan(actor, 'diagrams', 'read');
    const where: (SQL | undefined)[] = [
      this.visible(),
      scopeWhere(actor, { projectId: diagrams.projectId, leadId: projects.leadId }),
    ];
    if (q.project === 'none') where.push(isNull(diagrams.projectId));
    else if (q.project) {
      const p = await this.projectsSvc.findForActor(this.db, actor, q.project.toUpperCase());
      where.push(eq(diagrams.projectId, p.id));
    }
    if (q.q)
      where.push(
        or(
          ilike(diagrams.title, likeEscape(q.q)),
          ilike(diagrams.labelsText, likeEscape(q.q)),
          eq(diagrams.key, q.q.toUpperCase()),
        ),
      );
    const rows = await this.select()
      .where(and(...where))
      .orderBy(desc(diagrams.pinned), desc(diagrams.updatedAt))
      .limit(500);
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      title: r.title,
      pinned: r.pinned,
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      version: r.version,
      nodeCount: r.nodeCount,
      edgeCount: r.edgeCount,
      createdBy: asRef(r.createdBy),
      updatedBy: asRef(r.updatedBy),
      updatedAt: iso(r.updatedAt),
    }));
  }

  /** Diagram widoczny dla aktora (404 poza zakresem); forUpdate blokuje wiersz do końca transakcji. */
  async row(actor: Actor, key: string, db: DbOrTx = this.db, forUpdate = false) {
    let q = this.select(db)
      .where(and(eq(diagrams.key, key), this.visible()))
      .limit(1);
    if (forUpdate) q = q.for('update', { of: diagrams });
    const [r] = await q;
    if (!r) throw new NotFoundException(`Nie znaleziono diagramu ${key}`);
    assertInScope(actor, { projectId: r.projectId, leadId: r.leadId }, `Nie znaleziono diagramu ${key}`);
    return { ...r, doc: r.doc as unknown as DiagramDoc };
  }

  /** Aktualny tytuł i status zadań oraz notatek wskazanych przez węzły, w zakresie czytającego. */
  private async refs(actor: Actor, doc: DiagramDoc): Promise<Record<string, DiagramRefDto>> {
    const taskKeys = new Set<string>();
    const noteKeys = new Set<string>();
    for (const n of doc.nodes) {
      if (n.link && 'task' in n.link) taskKeys.add(n.link.task);
      if (n.link && 'note' in n.link) noteKeys.add(n.link.note);
    }
    const out: Record<string, DiagramRefDto> = {};
    const can = (r: 'tasks' | 'notes') => actor.kind === 'user' || !!actor.permissions[r]?.includes('read');
    if (taskKeys.size && can('tasks')) {
      const rows = await this.db
        .select({ key: tasks.key, title: tasks.title, status: tasks.status })
        .from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(
          and(
            inArray(tasks.key, [...taskKeys]),
            isNull(tasks.deletedAt),
            isNull(projects.deletedAt),
            scopeWhere(actor, { projectId: tasks.projectId, leadId: projects.leadId }),
          ),
        );
      for (const r of rows) out[r.key] = { type: 'task', title: r.title, status: r.status };
    }
    if (noteKeys.size && can('notes')) {
      const rows = await this.db
        .select({ key: notes.key, title: notes.title })
        .from(notes)
        .leftJoin(projects, eq(projects.id, notes.projectId))
        .where(
          and(
            inArray(notes.key, [...noteKeys]),
            isNull(notes.deletedAt),
            isNull(projects.deletedAt),
            scopeWhere(actor, { projectId: notes.projectId, leadId: projects.leadId }),
          ),
        );
      for (const r of rows) out[r.key] = { type: 'note', title: r.title };
    }
    return out;
  }

  private async dto(actor: Actor, r: Row): Promise<DiagramDto> {
    const [refs, [pending]] = await Promise.all([
      this.refs(actor, r.doc),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(changeRequests)
        .where(and(eq(changeRequests.objectId, r.id), eq(changeRequests.status, 'pending'))),
    ]);
    return {
      id: r.id,
      key: r.key,
      title: r.title,
      description: r.description,
      pinned: r.pinned,
      project: r.projectKey ? { key: r.projectKey, name: r.projectName! } : null,
      version: r.version,
      doc: r.doc,
      refs,
      createdBy: asRef(r.createdBy),
      updatedBy: asRef(r.updatedBy),
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
      pendingProposals: pending?.n ?? 0,
    };
  }

  async get(actor: Actor, key: string): Promise<DiagramDto> {
    assertCan(actor, 'diagrams', 'read');
    return this.dto(actor, await this.row(actor, key));
  }

  /** Diagram jako Mermaid albo SVG (dla agentów i miniatur). */
  async render(
    actor: Actor,
    key: string,
    format: 'mermaid' | 'svg',
    theme: 'light' | 'dark' = 'light',
  ): Promise<string> {
    assertCan(actor, 'diagrams', 'read');
    const r = await this.row(actor, key);
    if (format === 'mermaid') return `${toMermaid(r.doc)}\n`;
    return renderDiagramSvg(r.doc, {
      title: `${r.key} ${r.title}`,
      refs: await this.refs(actor, r.doc),
      theme,
    });
  }

  /** Układ i SVG bez zapisu: podgląd w oknie tworzenia. */
  async preview(actor: Actor, input: PreviewDiagramInput): Promise<DiagramPreviewDto> {
    assertCan(actor, 'diagrams', 'read');
    const { doc: src, warnings } = this.source(input);
    if (input.direction) src.direction = input.direction;
    const doc = await layoutDiagram(src, 'all');
    return {
      svg: renderDiagramSvg(doc, { title: 'Podgląd diagramu', theme: input.theme, pad: 16 }),
      nodes: doc.nodes.length,
      edges: doc.edges.length,
      warnings,
    };
  }

  private async written(
    actor: Actor,
    key: string,
    changes: DiagramChanges,
    warnings: string[] = [],
  ): Promise<DiagramWriteDto> {
    return { ...(await this.get(actor, key)), changes, warnings };
  }

  // ---------- Budowanie i sprawdzanie dokumentu ----------

  /** Dokument z wejścia (doc albo Mermaid); błędy jako 422 z komunikatem po polsku. */
  private source(input: { doc?: DiagramDoc; mermaid?: string }): { doc: DiagramDoc; warnings: string[] } {
    if (input.mermaid !== undefined) {
      try {
        const { doc, warnings } = parseMermaid(input.mermaid);
        return { doc: this.validate(doc), warnings };
      } catch (e) {
        if (e instanceof MermaidError)
          throw new UnprocessableEntityException({
            message: `Mermaid: ${e.message}`,
            errors: [{ path: 'mermaid', message: e.message }],
          });
        throw e;
      }
    }
    return { doc: input.doc ? structuredClone(input.doc) : emptyDiagram(), warnings: [] };
  }

  private validate(doc: DiagramDoc): DiagramDoc {
    const r = diagramDocSchema.safeParse(doc);
    if (!r.success)
      throw new UnprocessableEntityException({
        message: r.error.issues[0]?.message ?? 'Nieprawidłowy diagram',
        errors: r.error.issues.map((i) => ({ path: ['doc', ...i.path].join('.'), message: i.message })),
      });
    return r.data as DiagramDoc;
  }

  private assertSize(doc: DiagramDoc): void {
    if (Buffer.byteLength(JSON.stringify(doc)) > DIAGRAM_LIMITS.bytes)
      throw new UnprocessableEntityException(
        `Diagram jest za duży (limit ${DIAGRAM_LIMITS.bytes / 1024} KB jako JSON)`,
      );
  }

  private applyOps(doc: DiagramDoc, ops: DiagramOp[]) {
    try {
      return applyDiagramOps(doc, ops);
    } catch (e) {
      if (e instanceof DiagramOpError) {
        const msg = `Operacja ${e.index + 1} (${ops[e.index]?.op}): ${e.message}`;
        throw new UnprocessableEntityException({
          message: msg,
          errors: [{ path: `ops.${e.index}`, message: e.message }],
        });
      }
      throw e;
    }
  }

  private conflict(current: number, base: number): ConflictException {
    return new ConflictException({
      message: `Diagram zmienił się od wersji ${base} (aktualna: ${current}). Pobierz go ponownie i powtórz zmianę.`,
      extensions: { currentVersion: current },
    });
  }

  // ---------- Zapis ----------

  async create(
    user: Actor,
    input: CreateDiagramInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<DiagramWriteDto>> {
    assertCan(user, 'diagrams', 'create');
    if (!input.projectKey && !inScope(user, { projectId: null, leadId: null }))
      throw new ForbiddenException('Agent nie ma dostępu do diagramów bez projektu');
    const project = input.projectKey
      ? await this.projectsSvc.findForActor(this.db, user, input.projectKey)
      : null;
    if (project?.status === 'archived')
      throw new ConflictException('Projekt jest zarchiwizowany, nie można dodawać diagramów');
    const { doc: src, warnings } = this.source(input);
    if (input.direction) src.direction = input.direction;
    const mode: DiagramLayoutMode =
      input.layout ?? (src.nodes.some((n) => n.x !== undefined && n.y !== undefined) ? 'new' : 'all');
    const doc = await layoutDiagram(src, mode);
    this.assertSize(doc);
    if (isDraft(user))
      return this.drafts.propose(user, {
        action: 'create',
        objectType: 'diagram',
        projectId: project?.id ?? null,
        payload: { ...input },
        summary: `Nowy diagram „${input.title}”${input.projectKey ? ` w ${input.projectKey}` : ''} (${doc.nodes.length} węzłów, ${doc.edges.length} połączeń)`,
      });
    const key = await this.db.transaction(async (tx) => {
      const projectId = project?.id ?? null;
      const k = `D-${await nextNumber(tx, 'diagram')}`;
      const [d] = await tx
        .insert(diagrams)
        .values({
          key: k,
          projectId,
          title: input.title,
          description: input.description,
          pinned: input.pinned,
          doc: doc as unknown as Record<string, unknown>,
          nodeCount: doc.nodes.length,
          edgeCount: doc.edges.length,
          labelsText: diagramLabelsText(doc),
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: diagrams.id });
      const seq = await this.audit.record(tx, {
        type: 'diagram.created',
        actorId: user.id,
        objectType: 'diagram',
        objectId: d!.id,
        projectId,
        data: {
          key: k,
          title: input.title,
          projectKey: input.projectKey ?? null,
          version: 1,
          nodes: doc.nodes.length,
          edges: doc.edges.length,
          ...meta,
        },
      });
      await this.revisions.record(tx, {
        objectType: 'diagram',
        objectId: d!.id,
        title: input.title,
        content: canonicalJson(doc),
        actorId: user.id,
        eventSeq: seq,
      });
      return k;
    });
    return this.written(user, key, diffDiagrams(emptyDiagram(), doc), warnings);
  }

  /**
   * Wspólna ścieżka zmiany dokumentu: blokada wiersza, sprawdzenie wersji, nowa treść, układ,
   * zdarzenie i wersja w historii. Bez zmian nic nie zapisuje i nie podnosi wersji.
   */
  private async mutate(
    user: Actor,
    key: string,
    baseVersion: number | undefined,
    next: (cur: DiagramDoc) => Promise<DiagramDoc>,
    meta: ChangeMeta & { ops?: number },
  ): Promise<DiagramChanges> {
    return this.db.transaction(async (tx) => {
      const cur = await this.row(user, key, tx, true);
      if (baseVersion !== undefined && baseVersion !== cur.version)
        throw this.conflict(cur.version, baseVersion);
      const doc = await next(cur.doc);
      this.assertSize(doc);
      const changes = diffDiagrams(cur.doc, doc);
      if (isDiagramChangeEmpty(changes) && doc.direction === cur.doc.direction) return changes;
      const version = cur.version + 1;
      await tx
        .update(diagrams)
        .set({
          doc: doc as unknown as Record<string, unknown>,
          version,
          nodeCount: doc.nodes.length,
          edgeCount: doc.edges.length,
          labelsText: diagramLabelsText(doc),
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(diagrams.id, cur.id));
      const seq = await this.audit.record(tx, {
        type: 'diagram.updated',
        actorId: user.id,
        objectType: 'diagram',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, doc: true, version: [cur.version, version], changes: changesForEvent(changes), ...meta },
      });
      await this.revisions.record(tx, {
        objectType: 'diagram',
        objectId: cur.id,
        title: cur.title,
        content: canonicalJson(doc),
        actorId: user.id,
        eventSeq: seq,
        // Edycje człowieka łączymy w sesje; każde wywołanie agenta (i cofnięcie) to osobna wersja.
        sessionMs:
          user.kind === 'user' && !meta.revertOf && !meta.restoredFrom ? REVISION_SESSION_MS : undefined,
      });
      return changes;
    });
  }

  /** Dokument po operacjach i układzie (zapis i podgląd propozycji). */
  private async withOps(cur: DiagramDoc, input: Pick<DiagramOpsInput, 'ops' | 'layout'>) {
    const { doc, near } = this.applyOps(cur, input.ops);
    return layoutDiagram(doc, input.layout, near);
  }

  /** Nowa treść w miejsce bieżącej; Mermaid nie ma pozycji, więc przenosimy je dla tych samych id. */
  private async withDoc(cur: DiagramDoc, src: DiagramDoc, input: PutDiagramDocInput) {
    if (input.mermaid !== undefined) {
      const prev = new Map(cur.nodes.map((n) => [n.id, n]));
      for (const n of src.nodes) {
        const p = prev.get(n.id);
        if (p && p.shape === n.shape) Object.assign(n, { x: p.x, y: p.y, w: p.w, h: p.h });
      }
    }
    return layoutDiagram(src, input.layout);
  }

  /**
   * Podgląd propozycji agenta: zmiana zastosowana na bieżącej wersji, bez zapisu. Błąd stosowania
   * (np. węzeł usunięty od czasu propozycji) wraca w polu error, jak przy akceptacji.
   */
  async proposalPreview(
    actor: Actor,
    cr: {
      action: string;
      objectKey: string | null;
      payload: Record<string, unknown>;
      base: Record<string, unknown>;
    },
    theme: 'light' | 'dark',
  ): Promise<DiagramProposalPreviewDto> {
    assertCan(actor, 'diagrams', 'read');
    const cur = cr.action === 'create' || !cr.objectKey ? null : await this.row(actor, cr.objectKey);
    const before = cur?.doc ?? emptyDiagram();
    const p = cr.payload;
    let after = before;
    let error: string | null = null;
    try {
      if (cr.action === 'delete') after = emptyDiagram();
      else if (cr.action === 'create') {
        const { doc: src } = this.source(p as { doc?: DiagramDoc; mermaid?: string });
        if (typeof p.direction === 'string') src.direction = p.direction as DiagramDoc['direction'];
        const placed = src.nodes.some((n) => n.x !== undefined && n.y !== undefined);
        after = await layoutDiagram(
          src,
          (p.layout as DiagramLayoutMode | undefined) ?? (placed ? 'new' : 'all'),
        );
      } else if (Array.isArray(p.ops) && !p.ops.length)
        // Propozycja układu automatycznego (relayout) ma pustą listę operacji.
        after = await layoutDiagram(structuredClone(before), 'all');
      else if ('ops' in p) after = await this.withOps(before, diagramOpsSchema.parse(p));
      else if ('doc' in p || 'mermaid' in p) {
        const input = putDiagramDocSchema.parse({ baseVersion: cur?.version ?? 1, ...p });
        after = await this.withDoc(before, this.source(input).doc, input);
      }
    } catch (e) {
      if (!(e instanceof HttpException) && !(e instanceof Error && e.name === 'ZodError')) throw e;
      const r = e instanceof HttpException ? e.getResponse() : null;
      error =
        r && typeof r === 'object' && 'message' in r
          ? String((r as { message: unknown }).message)
          : e.message;
    }
    const view = diagramDiffView(before, after);
    const refs = await this.refs(actor, view.doc);
    const base = Number(cr.base.version);
    return {
      svg: renderDiagramSvg(view.doc, { refs, pad: 16, theme, marks: view, title: 'Podgląd propozycji' }),
      changes: view.changes,
      summary: describeDiagramChanges(view.changes),
      baseVersion: Number.isFinite(base) && base > 0 ? base : null,
      currentVersion: cur?.version ?? null,
      error,
    };
  }

  /** Operacje na elementach (główna ścieżka agentów). */
  async ops(
    user: Actor,
    key: string,
    input: DiagramOpsInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<DiagramWriteDto>> {
    assertCan(user, 'diagrams', 'update');
    if (isDraft(user)) {
      const cur = await this.row(user, key);
      if (input.baseVersion !== undefined && input.baseVersion !== cur.version)
        throw this.conflict(cur.version, input.baseVersion);
      this.applyOps(cur.doc, input.ops); // błędy od razu, nie dopiero przy akceptacji
      return this.drafts.propose(user, {
        action: 'update',
        objectType: 'diagram',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: { ops: input.ops, layout: input.layout },
        base: { version: cur.version },
        summary: `Zmiana ${key}: ${describeOps(input.ops)}`,
      });
    }
    const changes = await this.mutate(user, key, input.baseVersion, (cur) => this.withOps(cur, input), {
      ...meta,
      ops: input.ops.length,
    });
    return this.written(user, key, changes);
  }

  /** Zapis całego dokumentu (edytor, import Mermaid). Węzły o tych samych id zachowują pozycje. */
  async putDoc(
    user: Actor,
    key: string,
    input: PutDiagramDocInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<DiagramWriteDto>> {
    assertCan(user, 'diagrams', 'update');
    const { doc: src, warnings } = this.source(input);
    if (isDraft(user)) {
      const cur = await this.row(user, key);
      if (input.baseVersion !== cur.version) throw this.conflict(cur.version, input.baseVersion);
      return this.drafts.propose(user, {
        action: 'update',
        objectType: 'diagram',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: { ...input },
        base: { version: cur.version },
        summary: `Zmiana ${key}: nowa treść diagramu (${src.nodes.length} węzłów, ${src.edges.length} połączeń)`,
      });
    }
    const changes = await this.mutate(
      user,
      key,
      input.baseVersion,
      (cur) => this.withDoc(cur, src, input),
      meta,
    );
    return this.written(user, key, changes, warnings);
  }

  /** Układ automatyczny całego diagramu, opcjonalnie ze zmianą kierunku. */
  async relayout(
    user: Actor,
    key: string,
    input: DiagramLayoutInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<DiagramWriteDto>> {
    const ops: DiagramOp[] = input.direction ? [{ op: 'set_direction', direction: input.direction }] : [];
    if (isDraft(user) && !ops.length) {
      assertCan(user, 'diagrams', 'update');
      const cur = await this.row(user, key);
      return this.drafts.propose(user, {
        action: 'update',
        objectType: 'diagram',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: { ops: [], layout: 'all' },
        base: { version: cur.version },
        summary: `Zmiana ${key}: układ automatyczny`,
      });
    }
    return this.ops(user, key, { baseVersion: input.baseVersion, layout: 'all', ops }, meta);
  }

  /** Tytuł, opis, przypięcie i projekt (bez zmiany dokumentu i wersji). */
  async update(
    user: Actor,
    key: string,
    input: UpdateDiagramInput,
    meta: ChangeMeta = {},
  ): Promise<Maybe<DiagramDto>> {
    assertCan(user, 'diagrams', 'update');
    const cur = await this.row(user, key);
    let target: { id: string; key: string } | null | undefined;
    if (input.projectKey !== undefined && (input.projectKey ?? null) !== (cur.projectKey ?? null)) {
      if (input.projectKey === null) {
        if (!inScope(user, { projectId: null, leadId: null }))
          throw new ForbiddenException('Agent nie ma dostępu do diagramów bez projektu');
        target = null;
      } else {
        const p = await this.projectsSvc.findForActor(this.db, user, input.projectKey);
        if (p.status === 'archived')
          throw new ConflictException('Projekt jest zarchiwizowany, nie można przenosić do niego diagramów');
        target = { id: p.id, key: p.key };
      }
    }
    if (isDraft(user)) {
      const before: Record<string, unknown> = {
        title: cur.title,
        description: cur.description,
        pinned: cur.pinned,
        projectKey: cur.projectKey ?? null,
      };
      const fields = Object.keys(input).filter((k) => input[k as keyof UpdateDiagramInput] !== undefined);
      return this.drafts.propose(user, {
        action: 'update',
        objectType: 'diagram',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: Object.fromEntries(fields.map((f) => [f, input[f as keyof UpdateDiagramInput]])),
        base: Object.fromEntries(fields.map((f) => [f, before[f]])),
        summary: `Zmiana ${key}: ${fields.map((f) => ({ title: 'tytuł', description: 'opis', pinned: 'przypięcie', projectKey: 'projekt' })[f] ?? f).join(', ')}`,
      });
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(diagrams)
        .set({
          title: input.title,
          description: input.description,
          pinned: input.pinned,
          ...(target !== undefined ? { projectId: target?.id ?? null } : {}),
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(diagrams.id, cur.id));
      const titleChanged = input.title !== undefined && input.title !== cur.title;
      const seq = await this.audit.record(tx, {
        type: 'diagram.updated',
        actorId: user.id,
        objectType: 'diagram',
        objectId: cur.id,
        projectId: target !== undefined ? (target?.id ?? null) : cur.projectId,
        data: {
          key,
          ...(target !== undefined ? { projectKey: [cur.projectKey ?? null, target?.key ?? null] } : {}),
          ...(titleChanged ? { title: [cur.title, input.title] } : {}),
          ...(input.description !== undefined && input.description !== cur.description
            ? { description: true }
            : {}),
          ...(input.pinned !== undefined && input.pinned !== cur.pinned ? { pinned: input.pinned } : {}),
          ...meta,
        },
      });
      if (titleChanged)
        await this.revisions.record(tx, {
          objectType: 'diagram',
          objectId: cur.id,
          title: input.title!,
          content: canonicalJson(cur.doc),
          actorId: user.id,
          eventSeq: seq,
        });
    });
    return this.get(user, key);
  }

  async remove(user: Actor, key: string, meta: ChangeMeta = {}): Promise<Maybe<void>> {
    const cur = await this.row(user, key);
    if (meta.revertOf) assertCan(user, 'diagrams', 'update');
    else assertCanDelete(user, 'diagrams', { createdBy: cur.createdById, leadId: cur.leadId });
    if (isDraft(user))
      return this.drafts.propose(user, {
        action: 'delete',
        objectType: 'diagram',
        objectId: cur.id,
        objectKey: key,
        projectId: cur.projectId,
        payload: {},
        summary: `Usunięcie ${key} „${cur.title}”`,
      });
    await this.db.transaction(async (tx) => {
      await tx
        .update(diagrams)
        .set({ deletedAt: new Date(), deletedBy: user.id })
        .where(eq(diagrams.id, cur.id));
      await this.audit.record(tx, {
        type: 'diagram.deleted',
        actorId: user.id,
        objectType: 'diagram',
        objectId: cur.id,
        projectId: cur.projectId,
        data: { key, title: cur.title, ...meta },
      });
    });
  }

  // ---------- Historia ----------

  async revisionList(actor: Actor, key: string): Promise<RevisionDto[]> {
    assertCan(actor, 'diagrams', 'read');
    const r = await this.row(actor, key);
    return this.revisions.list('diagram', r.id);
  }

  /** Przywrócenie wersji z historii jako nowa wersja (tytuł i dokument). */
  async restoreRevision(
    user: Actor,
    key: string,
    id: number,
    meta: ChangeMeta = {},
  ): Promise<Maybe<DiagramWriteDto>> {
    assertCan(user, 'diagrams', 'update');
    const cur = await this.row(user, key);
    const v = await this.revisions.get('diagram', cur.id, id);
    const doc = this.validate(JSON.parse(v.content) as DiagramDoc);
    if (v.title !== cur.title) {
      const r = await this.update(user, key, { title: v.title }, meta);
      if (isProposed(r)) return r;
    }
    return this.putDoc(
      user,
      key,
      { baseVersion: cur.version, doc, layout: 'none' },
      { ...meta, restoredFrom: id },
    );
  }
}
