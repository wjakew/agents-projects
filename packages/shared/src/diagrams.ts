import { z } from 'zod';
import type { PrincipalRef, ProjectRef } from './domain';

/*
 * Diagramy (ADR-017): dokument JSON z węzłami i krawędziami. Ten plik jest wspólny dla API i UI:
 * schematy dokumentu i operacji, zastosowanie operacji, import i eksport Mermaid, domyślne rozmiary.
 * Układ (ELK) i renderer SVG są w API, bo potrzebują bibliotek, których przeglądarka nie musi ładować.
 */

// ---------- Słowniki ----------

export const DIAGRAM_SHAPES = [
  'rect',
  'rounded',
  'diamond',
  'ellipse',
  'cylinder',
  'note',
  'text',
  'task',
  'group',
] as const;
export type DiagramShape = (typeof DIAGRAM_SHAPES)[number];
export const DIAGRAM_SHAPE_LABELS: Record<DiagramShape, string> = {
  rect: 'Prostokąt',
  rounded: 'Zaokrąglony',
  diamond: 'Decyzja',
  ellipse: 'Elipsa',
  cylinder: 'Baza danych',
  note: 'Karteczka',
  text: 'Tekst',
  task: 'Zadanie',
  group: 'Ramka',
};
export const DIAGRAM_COLORS = ['blue', 'green', 'red', 'orange', 'purple', 'teal', 'grey', 'yellow'] as const;
export type DiagramColor = (typeof DIAGRAM_COLORS)[number];
export const DIAGRAM_DIRECTIONS = ['LR', 'TB'] as const;
export type DiagramDirection = (typeof DIAGRAM_DIRECTIONS)[number];
export const DIAGRAM_EDGE_STYLES = ['solid', 'dashed'] as const;
export const DIAGRAM_ARROWS = ['end', 'both', 'none'] as const;
/** Układ po zmianie: wszystko od nowa, tylko węzły bez pozycji albo bez układania. */
export const DIAGRAM_LAYOUTS = ['all', 'new', 'none'] as const;
export type DiagramLayoutMode = (typeof DIAGRAM_LAYOUTS)[number];

export const DIAGRAM_LIMITS = {
  nodes: 500,
  edges: 1000,
  ops: 200,
  label: 200,
  /** Rozmiar dokumentu jako JSON. */
  bytes: 512 * 1024,
  mermaid: 100_000,
} as const;

// ---------- Dokument ----------

const NODE_ID = /^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*$/;
export const diagramIdSchema = z
  .string({ error: 'Podaj identyfikator elementu' })
  .trim()
  .min(1, 'Podaj identyfikator elementu')
  .max(40, 'Identyfikator może mieć najwyżej 40 znaków')
  .regex(NODE_ID, 'Identyfikator: litery, cyfry, _ oraz - między nimi');

const label = z
  .string()
  .max(DIAGRAM_LIMITS.label, `Etykieta może mieć najwyżej ${DIAGRAM_LIMITS.label} znaków`);
const coord = z.number().finite().min(-100_000).max(100_000);
const size = z.number().finite().min(10, 'Rozmiar co najmniej 10').max(4000, 'Rozmiar najwyżej 4000');

export const diagramLinkSchema = z.union(
  [
    z.strictObject({
      task: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,9}$/, 'Nieprawidłowy klucz zadania'),
    }),
    z.strictObject({
      note: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^N-\d{1,9}$/, 'Nieprawidłowy klucz notatki'),
    }),
    z.strictObject({
      url: z
        .string()
        .trim()
        .max(2000)
        .pipe(z.url({ protocol: /^https?$/, error: 'Podaj adres http(s)://…' })),
    }),
  ],
  { error: 'Powiązanie: { task: "WEB-12" }, { note: "N-3" } albo { url: "https://…" }' },
);
export type DiagramLink = z.infer<typeof diagramLinkSchema>;

export const diagramNodeSchema = z.strictObject({
  id: diagramIdSchema,
  label: label.default(''),
  shape: z.enum(DIAGRAM_SHAPES, { error: 'Nieznany kształt' }).default('rect'),
  color: z.enum(DIAGRAM_COLORS, { error: 'Nieznany kolor' }).optional(),
  /** Ramka (węzeł 'group'), do której należy węzeł. */
  parent: diagramIdSchema.optional(),
  x: coord.optional(),
  y: coord.optional(),
  w: size.optional(),
  h: size.optional(),
  link: diagramLinkSchema.optional(),
});
export type DiagramNode = z.infer<typeof diagramNodeSchema>;

export const diagramEdgeSchema = z.strictObject({
  id: diagramIdSchema,
  from: diagramIdSchema,
  to: diagramIdSchema,
  label: label.optional(),
  style: z.enum(DIAGRAM_EDGE_STYLES).optional(),
  arrow: z.enum(DIAGRAM_ARROWS).optional(),
});
export type DiagramEdge = z.infer<typeof diagramEdgeSchema>;

export interface DiagramDoc {
  schema: 1;
  direction: DiagramDirection;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

/** Błędy spójności dokumentu (po polsku), pusta lista = dokument poprawny. */
export function diagramIssues(d: Pick<DiagramDoc, 'nodes' | 'edges'>): string[] {
  const out: string[] = [];
  if (d.nodes.length > DIAGRAM_LIMITS.nodes) out.push(`Najwyżej ${DIAGRAM_LIMITS.nodes} węzłów`);
  if (d.edges.length > DIAGRAM_LIMITS.edges) out.push(`Najwyżej ${DIAGRAM_LIMITS.edges} połączeń`);
  const nodes = new Map<string, DiagramNode>();
  for (const n of d.nodes) {
    if (nodes.has(n.id)) out.push(`Powtórzony identyfikator węzła „${n.id}”`);
    nodes.set(n.id, n);
  }
  for (const n of d.nodes) {
    if (n.parent === undefined) continue;
    const p = nodes.get(n.parent);
    if (!p) out.push(`Węzeł „${n.id}”: nie ma ramki „${n.parent}”`);
    else if (p.shape !== 'group') out.push(`Węzeł „${n.id}”: „${n.parent}” nie jest ramką`);
    else if (n.shape === 'group') out.push(`Ramka „${n.id}” nie może leżeć w innej ramce`);
  }
  const edges = new Set<string>();
  for (const e of d.edges) {
    if (edges.has(e.id)) out.push(`Powtórzony identyfikator połączenia „${e.id}”`);
    edges.add(e.id);
    for (const end of [e.from, e.to]) {
      const n = nodes.get(end);
      if (!n) out.push(`Połączenie „${e.id}”: nie ma węzła „${end}”`);
      else if (n.shape === 'group') out.push(`Połączenie „${e.id}”: nie można łączyć ramek („${end}”)`);
    }
    if (e.from === e.to) out.push(`Połączenie „${e.id}” prowadzi do tego samego węzła`);
  }
  return out.slice(0, 20);
}

export const diagramDocSchema = z
  .object({
    schema: z.literal(1).default(1),
    direction: z.enum(DIAGRAM_DIRECTIONS, { error: 'Kierunek: LR albo TB' }).default('LR'),
    nodes: z
      .array(diagramNodeSchema)
      .max(DIAGRAM_LIMITS.nodes, `Najwyżej ${DIAGRAM_LIMITS.nodes} węzłów`)
      .default([]),
    edges: z
      .array(diagramEdgeSchema)
      .max(DIAGRAM_LIMITS.edges, `Najwyżej ${DIAGRAM_LIMITS.edges} połączeń`)
      .default([]),
  })
  .superRefine((d, ctx) => {
    for (const message of diagramIssues(d)) ctx.addIssue({ code: 'custom', message });
  });

export const emptyDiagram = (direction: DiagramDirection = 'LR'): DiagramDoc => ({
  schema: 1,
  direction,
  nodes: [],
  edges: [],
});

// ---------- Operacje ----------

const nodeFields = {
  label: label.optional(),
  shape: z.enum(DIAGRAM_SHAPES, { error: 'Nieznany kształt' }).optional(),
  x: coord.optional(),
  y: coord.optional(),
  w: size.optional(),
  h: size.optional(),
};
export const diagramOpSchema = z.discriminatedUnion(
  'op',
  [
    z.strictObject({
      op: z.literal('add_node'),
      /** Pominięty: serwer nada n1, n2… */
      id: diagramIdSchema.optional(),
      ...nodeFields,
      color: z.enum(DIAGRAM_COLORS, { error: 'Nieznany kolor' }).optional(),
      parent: diagramIdSchema.optional(),
      link: diagramLinkSchema.optional(),
      /** Podpowiedź dla układu: postaw nowy węzeł obok tego. */
      near: diagramIdSchema.optional(),
    }),
    z.strictObject({
      op: z.literal('update_node'),
      id: diagramIdSchema,
      ...nodeFields,
      /** null usuwa wartość. */
      color: z.enum(DIAGRAM_COLORS, { error: 'Nieznany kolor' }).nullable().optional(),
      parent: diagramIdSchema.nullable().optional(),
      link: diagramLinkSchema.nullable().optional(),
    }),
    z.strictObject({ op: z.literal('remove_node'), id: diagramIdSchema }),
    z.strictObject({
      op: z.literal('add_edge'),
      id: diagramIdSchema.optional(),
      from: diagramIdSchema,
      to: diagramIdSchema,
      label: label.optional(),
      style: z.enum(DIAGRAM_EDGE_STYLES).optional(),
      arrow: z.enum(DIAGRAM_ARROWS).optional(),
    }),
    z.strictObject({
      op: z.literal('update_edge'),
      id: diagramIdSchema,
      from: diagramIdSchema.optional(),
      to: diagramIdSchema.optional(),
      label: label.nullable().optional(),
      style: z.enum(DIAGRAM_EDGE_STYLES).nullable().optional(),
      arrow: z.enum(DIAGRAM_ARROWS).nullable().optional(),
    }),
    z.strictObject({ op: z.literal('remove_edge'), id: diagramIdSchema }),
    z.strictObject({
      op: z.literal('set_direction'),
      direction: z.enum(DIAGRAM_DIRECTIONS, { error: 'Kierunek: LR albo TB' }),
    }),
  ],
  {
    error:
      'Nieznana operacja: add_node, update_node, remove_node, add_edge, update_edge, remove_edge, set_direction',
  },
);
export type DiagramOp = z.infer<typeof diagramOpSchema>;

/** Błąd operacji: index wskazuje operację w żądaniu (od 0). */
export class DiagramOpError extends Error {
  constructor(
    readonly index: number,
    message: string,
  ) {
    super(message);
  }
}

export interface DiagramChanges {
  nodes: { added: string[]; changed: string[]; removed: string[] };
  edges: { added: string[]; changed: string[]; removed: string[] };
}

const nextId = (prefix: string, taken: Set<string>): string => {
  let max = 0;
  const re = new RegExp(`^${prefix}(\\d+)$`);
  for (const id of taken) {
    const m = re.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
};

/**
 * Stosuje operacje do kopii dokumentu. Wszystkie albo żadna: błąd w operacji rzuca DiagramOpError.
 * Zwraca też podpowiedzi „near” dla układu i nowe węzły bez pozycji.
 */
export function applyDiagramOps(
  doc: DiagramDoc,
  ops: DiagramOp[],
): { doc: DiagramDoc; near: Record<string, string> } {
  const d: DiagramDoc = structuredClone(doc);
  const near: Record<string, string> = {};
  const node = (i: number, id: string) => {
    const n = d.nodes.find((x) => x.id === id);
    if (!n) throw new DiagramOpError(i, `Nie ma węzła „${id}”`);
    return n;
  };
  const edge = (i: number, id: string) => {
    const e = d.edges.find((x) => x.id === id);
    if (!e) throw new DiagramOpError(i, `Nie ma połączenia „${id}”`);
    return e;
  };
  const set = <T extends object>(o: T, k: keyof T, v: unknown) => {
    if (v === undefined) return;
    if (v === null) delete o[k];
    else (o as Record<keyof T, unknown>)[k] = v;
  };
  ops.forEach((op, i) => {
    switch (op.op) {
      case 'add_node': {
        const id = op.id ?? nextId('n', new Set(d.nodes.map((n) => n.id)));
        if (d.nodes.some((n) => n.id === id)) throw new DiagramOpError(i, `Węzeł „${id}” już istnieje`);
        if (op.parent !== undefined) node(i, op.parent);
        if (op.near !== undefined) {
          node(i, op.near);
          near[id] = op.near;
        }
        const n: DiagramNode = { id, label: op.label ?? '', shape: op.shape ?? (op.link ? 'task' : 'rect') };
        for (const k of ['color', 'parent', 'x', 'y', 'w', 'h', 'link'] as const) set(n, k, op[k]);
        d.nodes.push(n);
        break;
      }
      case 'update_node': {
        const n = node(i, op.id);
        if (op.parent) node(i, op.parent);
        for (const k of ['label', 'shape', 'color', 'parent', 'x', 'y', 'w', 'h', 'link'] as const)
          set(n, k, op[k]);
        break;
      }
      case 'remove_node': {
        node(i, op.id);
        d.nodes = d.nodes.filter((n) => n.id !== op.id);
        for (const n of d.nodes) if (n.parent === op.id) delete n.parent;
        d.edges = d.edges.filter((e) => e.from !== op.id && e.to !== op.id);
        break;
      }
      case 'add_edge': {
        const id = op.id ?? nextId('e', new Set(d.edges.map((e) => e.id)));
        if (d.edges.some((e) => e.id === id)) throw new DiagramOpError(i, `Połączenie „${id}” już istnieje`);
        node(i, op.from);
        node(i, op.to);
        const e: DiagramEdge = { id, from: op.from, to: op.to };
        for (const k of ['label', 'style', 'arrow'] as const) set(e, k, op[k]);
        d.edges.push(e);
        break;
      }
      case 'update_edge': {
        const e = edge(i, op.id);
        if (op.from) node(i, op.from);
        if (op.to) node(i, op.to);
        for (const k of ['from', 'to', 'label', 'style', 'arrow'] as const) set(e, k, op[k]);
        break;
      }
      case 'remove_edge': {
        edge(i, op.id);
        d.edges = d.edges.filter((e) => e.id !== op.id);
        break;
      }
      case 'set_direction':
        d.direction = op.direction;
        break;
    }
    // Spójność po każdej operacji, żeby błąd wskazywał właściwą operację.
    const issues = diagramIssues(d);
    if (issues.length) throw new DiagramOpError(i, issues[0]!);
  });
  return { doc: d, near };
}

/** Różnica dwóch wersji dokumentu po identyfikatorach. */
export function diffDiagrams(a: DiagramDoc, b: DiagramDoc): DiagramChanges {
  const cmp = <T extends { id: string }>(xs: T[], ys: T[]) => {
    const before = new Map(xs.map((x) => [x.id, canonicalJson(x)]));
    const after = new Map(ys.map((y) => [y.id, canonicalJson(y)]));
    return {
      added: [...after.keys()].filter((k) => !before.has(k)),
      changed: [...after.keys()].filter((k) => before.has(k) && before.get(k) !== after.get(k)),
      removed: [...before.keys()].filter((k) => !after.has(k)),
    };
  };
  return { nodes: cmp(a.nodes, b.nodes), edges: cmp(a.edges, b.edges) };
}

export function isDiagramChangeEmpty(c: DiagramChanges): boolean {
  return ![...Object.values(c.nodes), ...Object.values(c.edges)].some((x) => x.length);
}

// ---------- Różnice do podglądu (historia, propozycje, zmiany agenta) ----------

/** Oznaczenie elementu w podglądzie różnic. */
export type DiagramMark = 'add' | 'chg' | 'del';
export interface DiagramDiffView {
  /** Stan „po” z dołożonymi usuniętymi elementami (rysowanymi jako duchy). */
  doc: DiagramDoc;
  nodes: Record<string, DiagramMark>;
  edges: Record<string, DiagramMark>;
  changes: DiagramChanges;
}

/** Stan „po” z naniesionymi zmianami względem „przed”; usunięte elementy zostają jako duchy. */
export function diagramDiffView(before: DiagramDoc, after: DiagramDoc): DiagramDiffView {
  const changes = diffDiagrams(before, after);
  const nodes: Record<string, DiagramMark> = {};
  const edges: Record<string, DiagramMark> = {};
  for (const id of changes.nodes.added) nodes[id] = 'add';
  for (const id of changes.nodes.changed) nodes[id] = 'chg';
  for (const id of changes.nodes.removed) nodes[id] = 'del';
  for (const id of changes.edges.added) edges[id] = 'add';
  for (const id of changes.edges.changed) edges[id] = 'chg';
  for (const id of changes.edges.removed) edges[id] = 'del';
  const gone = new Set(changes.nodes.removed);
  const ghostNodes = before.nodes.filter((n) => gone.has(n.id));
  const ids = new Set([...after.nodes, ...ghostNodes].map((n) => n.id));
  const goneEdges = new Set(changes.edges.removed);
  const ghostEdges = before.edges.filter((e) => goneEdges.has(e.id) && ids.has(e.from) && ids.has(e.to));
  return {
    doc: {
      ...after,
      // Duch w ramce, której już nie ma, rysujemy bez ramki.
      nodes: [
        ...after.nodes,
        ...ghostNodes.map((n) => (n.parent && !ids.has(n.parent) ? { ...n, parent: undefined } : n)),
      ],
      edges: [...after.edges, ...ghostEdges],
    },
    nodes,
    edges,
    changes,
  };
}

function plPlural(n: number, [one, few, many]: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  return `${n} ${n === 1 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many}`;
}

/** Opis zmian po polsku, np. „dodano 2 węzły i 1 połączenie, zmieniono 1 węzeł”. */
export function describeDiagramChanges(c: DiagramChanges): string {
  const N: [string, string, string] = ['węzeł', 'węzły', 'węzłów'];
  const E: [string, string, string] = ['połączenie', 'połączenia', 'połączeń'];
  const part = (verb: string, k: 'added' | 'changed' | 'removed') => {
    const xs = [
      c.nodes[k].length ? plPlural(c.nodes[k].length, N) : '',
      c.edges[k].length ? plPlural(c.edges[k].length, E) : '',
    ].filter(Boolean);
    return xs.length ? `${verb} ${xs.join(' i ')}` : '';
  };
  return (
    [part('dodano', 'added'), part('zmieniono', 'changed'), part('usunięto', 'removed')]
      .filter(Boolean)
      .join(', ') || 'bez zmian w elementach'
  );
}

/** Etykiety do wyszukiwania pełnotekstowego. */
export function diagramLabelsText(d: DiagramDoc): string {
  return [...d.nodes.map((n) => n.label), ...d.edges.map((e) => e.label ?? '')]
    .filter(Boolean)
    .join('\n')
    .slice(0, 100_000);
}

/** Kolor węzła bez ustawionego koloru (UI i renderer SVG muszą się zgadzać). */
export function defaultNodeColor(shape: DiagramShape): DiagramColor {
  switch (shape) {
    case 'diamond':
      return 'orange';
    case 'cylinder':
      return 'teal';
    case 'note':
      return 'yellow';
    case 'ellipse':
    case 'text':
    case 'group':
      return 'grey';
    default:
      return 'blue';
  }
}

/** JSON z posortowanymi kluczami: porównywalny niezależnie od kolejności pól (jsonb ją zmienia). */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );
}

// ---------- Rozmiary ----------

const CHARS_PER_LINE = 26;
function labelLines(text: string): number {
  return text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
}

/** Domyślny rozmiar węzła z etykiety i kształtu (gdy nie podano w i h). */
export function defaultNodeSize(n: Pick<DiagramNode, 'label' | 'shape'>): { w: number; h: number } {
  const longest = Math.max(0, ...n.label.split('\n').map((l) => Math.min(l.length, CHARS_PER_LINE)));
  const lines = Math.min(6, labelLines(n.label));
  let w = Math.round(Math.min(240, Math.max(110, longest * 7.4 + 36)));
  let h = Math.max(56, lines * 18 + 26);
  switch (n.shape) {
    case 'diamond':
      w = Math.min(300, Math.round(w * 1.35));
      h = Math.max(90, Math.round(h * 1.5));
      break;
    case 'ellipse':
      w += 24;
      break;
    case 'cylinder':
      h = Math.max(80, h + 20);
      break;
    case 'task':
      w = Math.max(w, 180);
      h = Math.max(74, lines * 18 + 50);
      break;
    case 'text':
      h = lines * 18 + 14;
      break;
    case 'note':
      h = Math.max(64, h);
      break;
  }
  return { w, h };
}

// ---------- Mermaid ----------

export class MermaidError extends Error {}

const SHAPE_OPENERS: [string, string, DiagramShape][] = [
  ['((', '))', 'ellipse'],
  ['([', '])', 'rounded'],
  ['[(', ')]', 'cylinder'],
  ['[[', ']]', 'rect'],
  ['{{', '}}', 'diamond'],
  ['[', ']', 'rect'],
  ['(', ')', 'rounded'],
  ['{', '}', 'diamond'],
  ['>', ']', 'rect'],
];
const MERMAID_ID = /^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*/;
const unescapeLabel = (s: string) =>
  s
    .replace(/[ \t]*<br\s*\/?>[ \t]*/gi, '\n')
    .replace(/#quot;/g, '"')
    .replace(/#124;/g, '|')
    .trim();

/** Podział linii na instrukcje po „;” poza cudzysłowami i encjami (#quot;). */
function splitStatements(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"') quoted = !quoted;
    if (c === ';' && !quoted && !/#\w+$/.test(cur)) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/**
 * Import podzbioru Mermaid flowchart: kształty, krawędzie z etykietami, łańcuchy, &, subgraph jako
 * ramka. Dyrektywy w komentarzach odtwarzają to, czego Mermaid nie ma: %% task: id WEB-12,
 * %% note: id N-3, %% shape: id note, %% color: id blue. Dokument wynikowy nie ma pozycji.
 */
export function parseMermaid(src: string): { doc: DiagramDoc; warnings: string[] } {
  if (src.length > DIAGRAM_LIMITS.mermaid)
    throw new MermaidError(`Kod Mermaid może mieć najwyżej ${DIAGRAM_LIMITS.mermaid} znaków`);
  const warnings: string[] = [];
  const warn = (m: string) => {
    if (warnings.length < 20) warnings.push(m);
  };
  const lines = src.replace(/\r/g, '').split('\n');
  const doc = emptyDiagram();
  const nodes = new Map<string, DiagramNode>();
  const directives: [string, string, string][] = [];
  const groupStack: string[] = [];
  let header = false;
  let edgeNo = 0;

  const touch = (id: string, text?: string, shape?: DiagramShape) => {
    let n = nodes.get(id);
    if (!n) {
      if (nodes.size >= DIAGRAM_LIMITS.nodes)
        throw new MermaidError(`Najwyżej ${DIAGRAM_LIMITS.nodes} węzłów`);
      n = { id, label: id, shape: 'rect' };
      nodes.set(id, n);
      doc.nodes.push(n);
    }
    // Jak w Mermaid: węzeł użyty w subgraph trafia do tej ramki, nawet jeśli zdefiniowano go wcześniej.
    const parent = groupStack.at(-1);
    if (parent && n.shape !== 'group') n.parent = parent;
    if (text !== undefined) {
      let l = unescapeLabel(text);
      if (l.length > DIAGRAM_LIMITS.label) {
        warn(`Skrócono etykietę węzła „${id}”`);
        l = l.slice(0, DIAGRAM_LIMITS.label);
      }
      n.label = l;
    }
    if (shape) n.shape = shape;
    return n;
  };

  /** Węzeł z opcjonalnym kształtem od pozycji 0; zwraca id i resztę. */
  const readNode = (s: string): { id: string; rest: string } | null => {
    const m = MERMAID_ID.exec(s);
    if (!m) return null;
    const id = m[0];
    let rest = s.slice(id.length);
    for (const [open, close, shape] of SHAPE_OPENERS) {
      if (!rest.startsWith(open)) continue;
      let body = rest.slice(open.length);
      let text: string;
      if (body.startsWith('"')) {
        const end = body.indexOf('"', 1);
        if (end < 0) throw new MermaidError(`Niezamknięty cudzysłów przy węźle „${id}”`);
        text = body.slice(1, end);
        body = body.slice(end + 1);
        if (!body.startsWith(close))
          throw new MermaidError(`Oczekiwano „${close}” po etykiecie węzła „${id}”`);
      } else {
        const end = body.indexOf(close);
        if (end < 0) throw new MermaidError(`Niezamknięty kształt węzła „${id}” (brak „${close}”)`);
        text = body.slice(0, end);
        body = body.slice(end);
      }
      rest = body.slice(close.length);
      if (open === '{{' || open === '[[' || open === '>')
        warn(`Kształt „${open}${close}” węzła „${id}” zastąpiono najbliższym obsługiwanym`);
      touch(id, text, shape);
      break;
    }
    if (rest.startsWith(':::')) {
      const cls = /^:::[A-Za-z0-9_-]+/.exec(rest)![0];
      rest = rest.slice(cls.length);
      warn(`Pominięto klasę ${cls}`);
    }
    touch(id);
    return { id, rest: rest.trimStart() };
  };

  /** Grupa węzłów połączonych „&”. */
  const readGroup = (s: string): { ids: string[]; rest: string } | null => {
    const ids: string[] = [];
    let rest = s;
    for (;;) {
      const n = readNode(rest);
      if (!n) return ids.length ? { ids, rest } : null;
      ids.push(n.id);
      rest = n.rest;
      if (!rest.startsWith('&')) return { ids, rest };
      rest = rest.slice(1).trimStart();
    }
  };

  const INLINE = /^(<)?(--|==|-\.)(?![-.=>])\s*(.+?)\s*(-{2,}>|={2,}>|\.-+>|-{3,}|={3,}|\.-+)\s*/;
  const PLAIN = /^(<)?(-{2,}>|={2,}>|-\.+->|-{3,}|={3,}|-\.+-|--[ox]|==[ox])\s*(?:\|([^|]*)\|\s*)?/;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('%%')) {
      const m = /^%%\s*(task|note|shape|color)\s*:\s*([A-Za-z0-9_-]+)\s+(\S+)\s*$/i.exec(line);
      if (m) directives.push([m[1]!.toLowerCase(), m[2]!, m[3]!]);
      continue;
    }
    if (!header) {
      const h = /^(flowchart|graph)(?:\s+(LR|RL|TB|TD|BT))?\s*;?\s*$/i.exec(line);
      if (!h) {
        const kind = /^([A-Za-z-]+)/.exec(line)?.[1] ?? line;
        throw new MermaidError(
          /^(flowchart|graph)\b/i.test(line)
            ? 'Nieznany kierunek: użyj LR, RL, TB, TD albo BT'
            : `Obsługiwany jest tylko „flowchart” (otrzymano „${kind}”)`,
        );
      }
      doc.direction = /LR|RL/i.test(h[2] ?? 'TB') ? 'LR' : 'TB';
      if (/RL|BT/i.test(h[2] ?? '')) warn(`Kierunek ${h[2]} zamieniono na ${doc.direction}`);
      header = true;
      continue;
    }
    for (const stmt of splitStatements(line)) {
      const sg = /^subgraph\s+(.+)$/i.exec(stmt);
      if (sg) {
        let def = sg[1]!.trim();
        let id: string;
        let title: string;
        const m = /^([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*\[\s*"?(.*?)"?\s*\]$/.exec(def);
        if (m) {
          id = m[1]!;
          title = m[2]!;
        } else if (MERMAID_ID.exec(def)?.[0] === def) {
          id = def;
          title = def;
        } else {
          def = def.replace(/^"|"$/g, '');
          title = def;
          id = nextId('g', new Set(nodes.keys()));
        }
        if (nodes.has(id)) throw new MermaidError(`Ramka „${id}” ma ten sam identyfikator co węzeł`);
        if (groupStack.length) warn(`Zagnieżdżona ramka „${id}” jest pokazana obok nadrzędnej`);
        const g: DiagramNode = {
          id,
          label: unescapeLabel(title).slice(0, DIAGRAM_LIMITS.label),
          shape: 'group',
        };
        nodes.set(id, g);
        doc.nodes.push(g);
        groupStack.push(id);
        continue;
      }
      if (/^end$/i.test(stmt)) {
        if (!groupStack.pop()) warn('Nadmiarowe „end”');
        continue;
      }
      if (/^direction\s/i.test(stmt)) continue;
      if (/^(style|classDef|class|click|linkStyle)\b/i.test(stmt)) {
        warn(`Pominięto: ${stmt.split(/\s/)[0]}`);
        continue;
      }
      let left = readGroup(stmt);
      if (!left) {
        warn(`Nie rozpoznano: ${stmt.slice(0, 80)}`);
        continue;
      }
      while (left?.rest) {
        const m = INLINE.exec(left.rest) ?? PLAIN.exec(left.rest);
        if (!m) {
          warn(`Nie rozpoznano: ${left.rest.slice(0, 80)}`);
          break;
        }
        const inline = m.length === 5;
        const arrowTxt = inline ? `${m[2]}${m[4]}` : m[2]!;
        const text = m[3];
        const right = readGroup(left.rest.slice(m[0].length));
        if (!right) {
          warn(`Brak węzła po strzałce: ${stmt.slice(0, 80)}`);
          break;
        }
        const head = /[>ox]$/.test(arrowTxt);
        const arrow = m[1] && head ? 'both' : head ? undefined : 'none';
        const dashed = arrowTxt.includes('.');
        for (const from of left.ids)
          for (const to of right.ids) {
            if (from === to) {
              warn(`Pominięto połączenie węzła „${from}” z samym sobą`);
              continue;
            }
            if (nodes.get(from)?.shape === 'group' || nodes.get(to)?.shape === 'group') {
              warn(`Pominięto połączenie z ramką (${from} → ${to})`);
              continue;
            }
            if (doc.edges.length >= DIAGRAM_LIMITS.edges)
              throw new MermaidError(`Najwyżej ${DIAGRAM_LIMITS.edges} połączeń`);
            const e: DiagramEdge = { id: `e${++edgeNo}`, from, to };
            const l = text ? unescapeLabel(text).slice(0, DIAGRAM_LIMITS.label) : '';
            if (l) e.label = l;
            if (dashed) e.style = 'dashed';
            if (arrow) e.arrow = arrow;
            doc.edges.push(e);
          }
        left = right;
      }
    }
  }
  if (!header) throw new MermaidError('Pusty kod: zacznij od „flowchart LR” albo „flowchart TB”');
  if (groupStack.length) warn('Brak „end” dla ramki');

  for (const [kind, id, value] of directives) {
    const n = nodes.get(id);
    if (!n) {
      warn(`Dyrektywa ${kind}: nie ma węzła „${id}”`);
      continue;
    }
    const v = value.toUpperCase();
    if (kind === 'task' && /^[A-Z][A-Z0-9]{0,9}-\d{1,9}$/.test(v)) {
      n.link = { task: v };
      if (n.shape === 'rect') n.shape = 'task';
    } else if (kind === 'note' && /^N-\d{1,9}$/.test(v)) n.link = { note: v };
    else if (kind === 'shape' && (DIAGRAM_SHAPES as readonly string[]).includes(value) && value !== 'group')
      n.shape = value as DiagramShape;
    else if (kind === 'color' && (DIAGRAM_COLORS as readonly string[]).includes(value))
      n.color = value as DiagramColor;
    else warn(`Nieprawidłowa dyrektywa: ${kind} ${id} ${value}`);
  }
  if (!doc.nodes.length) throw new MermaidError('Kod nie zawiera żadnych węzłów');
  return { doc, warnings };
}

const MERMAID_SHAPE: Record<DiagramShape, [string, string]> = {
  rect: ['[', ']'],
  rounded: ['(', ')'],
  diamond: ['{', '}'],
  ellipse: ['((', '))'],
  cylinder: ['[(', ')]'],
  note: ['[', ']'],
  text: ['[', ']'],
  task: ['[', ']'],
  group: ['[', ']'],
};
const mermaidText = (s: string) => s.replace(/"/g, '#quot;').replace(/\n/g, '<br>');

/** Eksport do Mermaid. Kształty i powiązania spoza Mermaid trafiają do dyrektyw %%, pozycje nie. */
export function toMermaid(d: DiagramDoc): string {
  const out = [`flowchart ${d.direction}`];
  const extra: string[] = [];
  const nodeLine = (n: DiagramNode, indent: string) => {
    const [o, c] = MERMAID_SHAPE[n.shape];
    out.push(`${indent}${n.id}${o}"${mermaidText(n.label)}"${c}`);
    if (['note', 'text'].includes(n.shape) || (n.shape === 'task' && !(n.link && 'task' in n.link)))
      extra.push(`%% shape: ${n.id} ${n.shape}`);
    if (n.color) extra.push(`%% color: ${n.id} ${n.color}`);
    if (n.link && 'task' in n.link) extra.push(`%% task: ${n.id} ${n.link.task}`);
    if (n.link && 'note' in n.link) extra.push(`%% note: ${n.id} ${n.link.note}`);
  };
  for (const g of d.nodes.filter((n) => n.shape === 'group')) {
    out.push(`  subgraph ${g.id} ["${mermaidText(g.label)}"]`);
    for (const n of d.nodes.filter((x) => x.parent === g.id)) nodeLine(n, '    ');
    out.push('  end');
  }
  for (const n of d.nodes.filter((x) => x.shape !== 'group' && !x.parent)) nodeLine(n, '  ');
  for (const e of d.edges) {
    const dashed = e.style === 'dashed';
    const arrow = e.arrow ?? 'end';
    const body = arrow === 'none' ? (dashed ? '-.-' : '---') : dashed ? '-.->' : '-->';
    const pre = arrow === 'both' ? '<' : '';
    const lbl = e.label ? `|${mermaidText(e.label).replace(/\|/g, '#124;')}|` : '';
    out.push(`  ${e.from} ${pre}${body}${lbl} ${e.to}`);
  }
  return [...out, ...extra.map((x) => `  ${x}`)].join('\n');
}

// ---------- Wejście API ----------

const title = z
  .string({ error: 'Podaj tytuł' })
  .trim()
  .min(1, 'Podaj tytuł')
  .max(200, 'Tytuł może mieć najwyżej 200 znaków');
const description = z.string().max(5000, 'Opis może mieć najwyżej 5000 znaków');
const projectKey = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Nieprawidłowy klucz projektu');
const mermaid = z
  .string()
  .max(DIAGRAM_LIMITS.mermaid, `Kod Mermaid może mieć najwyżej ${DIAGRAM_LIMITS.mermaid} znaków`);
const baseVersion = z
  .number({ error: 'baseVersion: numer wersji, na której opiera się zmiana' })
  .int()
  .min(1);

export const createDiagramSchema = z
  .object({
    title,
    description: description.default(''),
    projectKey: projectKey.nullable().optional(),
    pinned: z.boolean().default(false),
    /** Dokument JSON albo kod Mermaid; bez obu powstaje pusty diagram. */
    doc: diagramDocSchema.optional(),
    mermaid: mermaid.optional(),
    /** Kierunek dla pustego diagramu albo nadpisanie kierunku z doc / mermaid. */
    direction: z.enum(DIAGRAM_DIRECTIONS).optional(),
    /** Domyślnie „all” dla Mermaid i dokumentu bez pozycji, „new” gdy pozycje podano. */
    layout: z.enum(DIAGRAM_LAYOUTS).optional(),
  })
  .refine((v) => !(v.doc && v.mermaid !== undefined), {
    error: 'Podaj doc albo mermaid, nie oba',
    path: ['mermaid'],
  });
export type CreateDiagramInput = z.infer<typeof createDiagramSchema>;

export const updateDiagramSchema = z
  .object({
    title: title.optional(),
    description: description.optional(),
    pinned: z.boolean().optional(),
    projectKey: projectKey.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { error: 'Brak zmian do zapisania' });
export type UpdateDiagramInput = z.infer<typeof updateDiagramSchema>;

/** Zapis całego dokumentu (edytor, import): wymaga aktualnej wersji. */
export const putDiagramDocSchema = z
  .object({
    baseVersion,
    doc: diagramDocSchema.optional(),
    mermaid: mermaid.optional(),
    layout: z.enum(DIAGRAM_LAYOUTS).default('none'),
  })
  .refine((v) => (v.doc === undefined) !== (v.mermaid === undefined), {
    error: 'Podaj doc albo mermaid',
    path: ['doc'],
  });
export type PutDiagramDocInput = z.infer<typeof putDiagramDocSchema>;

export const diagramOpsSchema = z.object({
  /** Opcjonalnie: 409, jeśli diagram zmienił się od tej wersji. */
  baseVersion: baseVersion.optional(),
  layout: z.enum(DIAGRAM_LAYOUTS).default('new'),
  ops: z
    .array(diagramOpSchema)
    .min(1, 'Podaj co najmniej jedną operację')
    .max(DIAGRAM_LIMITS.ops, `Najwyżej ${DIAGRAM_LIMITS.ops} operacji w jednym wywołaniu`),
});
export type DiagramOpsInput = z.infer<typeof diagramOpsSchema>;

export const diagramLayoutSchema = z.object({
  baseVersion: baseVersion.optional(),
  direction: z.enum(DIAGRAM_DIRECTIONS).optional(),
});
export type DiagramLayoutInput = z.infer<typeof diagramLayoutSchema>;

export const DIAGRAM_FORMATS = ['json', 'mermaid', 'svg'] as const;
export type DiagramFormat = (typeof DIAGRAM_FORMATS)[number];
export const DIAGRAM_THEMES = ['light', 'dark'] as const;
export const diagramGetQuerySchema = z.object({
  format: z.enum(DIAGRAM_FORMATS, { error: 'Format: json, mermaid albo svg' }).default('json'),
  /** Kolory SVG: jasny (domyślnie) albo ciemny motyw. */
  theme: z.enum(DIAGRAM_THEMES, { error: 'Motyw: light albo dark' }).default('light'),
});
export type DiagramGetQuery = z.infer<typeof diagramGetQuerySchema>;

/** Podgląd bez zapisu: układ i SVG dla kodu Mermaid albo dokumentu (okno „Nowy diagram”). */
export const previewDiagramSchema = z
  .object({
    doc: diagramDocSchema.optional(),
    mermaid: mermaid.optional(),
    direction: z.enum(DIAGRAM_DIRECTIONS).optional(),
    theme: z.enum(DIAGRAM_THEMES).default('light'),
  })
  .refine((v) => (v.doc === undefined) !== (v.mermaid === undefined), {
    error: 'Podaj doc albo mermaid',
    path: ['mermaid'],
  });
export type PreviewDiagramInput = z.infer<typeof previewDiagramSchema>;
export interface DiagramPreviewDto {
  svg: string;
  nodes: number;
  edges: number;
  warnings: string[];
}

export const diagramThemeQuerySchema = z.object({
  theme: z.enum(DIAGRAM_THEMES, { error: 'Motyw: light albo dark' }).default('light'),
});

/** Podgląd propozycji agenta (tryb draft) na bieżącej wersji diagramu. */
export interface DiagramProposalPreviewDto {
  /** SVG stanu po zmianie z obrysami: dodane, zmienione, usunięte (duchy). */
  svg: string;
  changes: DiagramChanges;
  /** Np. „dodano 2 węzły, zmieniono 1 połączenie”. */
  summary: string;
  /** Wersja, na której agent oparł propozycję, i wersja aktualna (null dla nowego diagramu). */
  baseVersion: number | null;
  currentVersion: number | null;
  /** Propozycji nie da się zastosować na bieżącej wersji (np. usunięty węzeł). */
  error: string | null;
}
export const diagramListQuerySchema = z.object({
  project: z.string().trim().max(10).optional(),
  q: z.string().trim().max(200).optional(),
});
export type DiagramListQuery = z.infer<typeof diagramListQuerySchema>;

// ---------- DTO ----------

/** Aktualny stan obiektu wskazanego przez węzeł (tylko te, które czytający widzi). */
export interface DiagramRefDto {
  type: 'task' | 'note';
  title: string;
  /** Status zadania. */
  status?: string;
}
export interface DiagramDto {
  id: string;
  key: string;
  title: string;
  description: string;
  pinned: boolean;
  project: ProjectRef | null;
  version: number;
  doc: DiagramDoc;
  /** Klucz → stan zadania lub notatki, do których prowadzą węzły. */
  refs: Record<string, DiagramRefDto>;
  createdBy: PrincipalRef | null;
  updatedBy: PrincipalRef | null;
  createdAt: string;
  updatedAt: string;
  pendingProposals: number;
}
/** Wynik zapisu: diagram, co się zmieniło i ostrzeżenia importu. */
export interface DiagramWriteDto extends DiagramDto {
  changes: DiagramChanges;
  warnings: string[];
}
export interface DiagramListItemDto {
  id: string;
  key: string;
  title: string;
  pinned: boolean;
  project: ProjectRef | null;
  version: number;
  nodeCount: number;
  edgeCount: number;
  createdBy: PrincipalRef | null;
  updatedBy: PrincipalRef | null;
  updatedAt: string;
}
