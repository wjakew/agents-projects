import {
  type DiagramColor,
  type DiagramDoc,
  type DiagramEdge,
  type DiagramNode,
  type DiagramRefDto,
  type DiagramShape,
  defaultNodeColor,
  defaultNodeSize,
} from '@ap/shared';
import type { Edge, Node, NodeChange, XYPosition } from '@xyflow/react';

/*
 * Dokument diagramu trzyma pozycje bezwzględne (tak jak API i agenci). React Flow wymaga pozycji
 * węzłów w ramce względem ramki, więc tu są obie strony przeliczenia. Dokument jest jedynym źródłem
 * prawdy: węzły React Flow liczymy z niego przy każdej zmianie.
 */

export type ShapeNodeData = { node: DiagramNode; ref?: DiagramRefDto };
export type ShapeFlowNode = Node<ShapeNodeData, 'shape'>;
export type DiagramEdgeData = { edge: DiagramEdge };
export type DiagramFlowEdge = Edge<DiagramEdgeData, 'diagram'>;

export type Box = { x: number; y: number; w: number; h: number };
export const GROUP_SIZE = { w: 240, h: 140 };
const GROUP_PAD = { top: 40, side: 24, bottom: 20 };

export const SHAPE_LABELS: Record<DiagramShape, string> = {
  rect: 'Prostokąt',
  rounded: 'Zaokrąglony',
  diamond: 'Decyzja',
  ellipse: 'Elipsa',
  cylinder: 'Baza danych',
  note: 'Karteczka',
  text: 'Tekst',
  task: 'Karta zadania',
  group: 'Ramka',
};
export const COLOR_LABELS: Record<DiagramColor, string> = {
  blue: 'Niebieski',
  green: 'Zielony',
  red: 'Czerwony',
  orange: 'Pomarańczowy',
  purple: 'Fioletowy',
  teal: 'Morski',
  grey: 'Szary',
  yellow: 'Żółty',
};

export const colorOf = (n: DiagramNode): DiagramColor => n.color ?? defaultNodeColor(n.shape);

export function boxOf(n: DiagramNode): Box {
  const s = n.shape === 'group' ? GROUP_SIZE : defaultNodeSize(n);
  return { x: n.x ?? 0, y: n.y ?? 0, w: n.w ?? s.w, h: n.h ?? s.h };
}

const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Boki, przez które idzie połączenie: wzdłuż dominującej osi między środkami węzłów. */
export function sides(a: Box, b: Box): [string, string] {
  const ca = center(a);
  const cb = center(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  if (Math.abs(dx) * (a.h + b.h) >= Math.abs(dy) * (a.w + b.w) * 0.8)
    return dx >= 0 ? ['r', 'l'] : ['l', 'r'];
  return dy >= 0 ? ['b', 't'] : ['t', 'b'];
}

/** Węzły i krawędzie dla React Flow: ramki przed dziećmi, pozycje dzieci względem ramki. */
export function toFlow(
  doc: DiagramDoc,
  refs: Record<string, DiagramRefDto>,
  selected: ReadonlySet<string>,
  readOnly: boolean,
): { nodes: ShapeFlowNode[]; edges: DiagramFlowEdge[] } {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const ordered = [
    ...doc.nodes.filter((n) => n.shape === 'group'),
    ...doc.nodes.filter((n) => n.shape !== 'group'),
  ];
  const nodes = ordered.map((n): ShapeFlowNode => {
    const b = boxOf(n);
    const parent = n.parent ? byId.get(n.parent) : undefined;
    const p = parent ? boxOf(parent) : null;
    const key = n.link ? ('task' in n.link ? n.link.task : 'note' in n.link ? n.link.note : null) : null;
    return {
      id: n.id,
      type: 'shape',
      position: { x: b.x - (p?.x ?? 0), y: b.y - (p?.y ?? 0) },
      ...(parent ? { parentId: parent.id } : {}),
      width: b.w,
      height: b.h,
      measured: { width: b.w, height: b.h },
      data: { node: n, ref: key ? refs[key] : undefined },
      selected: selected.has(n.id),
      draggable: !readOnly,
      connectable: !readOnly,
      zIndex: n.shape === 'group' ? -1 : 1,
      ...(n.shape === 'group' ? { className: 'dg-group' } : {}),
    };
  });
  const edges = doc.edges.flatMap((e): DiagramFlowEdge[] => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return [];
    const [sh, th] = sides(boxOf(a), boxOf(b));
    const sel = selected.has(e.id);
    return [
      {
        id: e.id,
        type: 'diagram',
        source: e.from,
        target: e.to,
        sourceHandle: sh,
        targetHandle: th,
        selected: sel,
        data: { edge: e },
        zIndex: 0,
      },
    ];
  });
  return { nodes, edges };
}

/**
 * Przesunięcia i zmiany rozmiaru z React Flow → pozycje bezwzględne w dokumencie.
 * Ruch ramki przesuwa jej dzieci; dziecko z własną zmianą liczymy względem nowej pozycji ramki.
 */
export function applyGeometry(doc: DiagramDoc, changes: NodeChange<ShapeFlowNode>[]): DiagramDoc | null {
  const pos = new Map<string, XYPosition>();
  const dims = new Map<string, { width: number; height: number }>();
  for (const c of changes) {
    if (c.type === 'position' && c.position) pos.set(c.id, c.position);
    if (c.type === 'dimensions' && c.resizing !== undefined && c.dimensions) dims.set(c.id, c.dimensions);
  }
  if (!pos.size && !dims.size) return null;
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const nodes = doc.nodes.map((n) => ({ ...n }));
  const next = new Map(nodes.map((n) => [n.id, n]));
  const delta = new Map<string, XYPosition>();
  // Najpierw ramki (bez rodzica): nowa pozycja i przesunięcie dla dzieci.
  for (const n of nodes) {
    if (n.shape !== 'group') continue;
    const p = pos.get(n.id);
    const old = boxOf(byId.get(n.id)!);
    if (p) {
      n.x = Math.round(p.x);
      n.y = Math.round(p.y);
      delta.set(n.id, { x: n.x - old.x, y: n.y - old.y });
    }
  }
  for (const n of nodes) {
    const d = dims.get(n.id);
    if (d) {
      n.w = Math.round(d.width);
      n.h = Math.round(d.height);
    }
    if (n.shape === 'group') continue;
    const parent = n.parent ? next.get(n.parent) : undefined;
    const p = pos.get(n.id);
    if (p) {
      const base = parent ? boxOf(parent) : { x: 0, y: 0 };
      n.x = Math.round(base.x + p.x);
      n.y = Math.round(base.y + p.y);
    } else if (n.parent && delta.has(n.parent)) {
      const dl = delta.get(n.parent)!;
      const b = boxOf(n);
      n.x = b.x + dl.x;
      n.y = b.y + dl.y;
    }
  }
  return { ...doc, nodes };
}

/** Po upuszczeniu: węzeł należy do ramki, w której leży jego środek; ramka rośnie, by go objąć. */
export function reparent(doc: DiagramDoc, ids: string[]): DiagramDoc {
  const nodes = doc.nodes.map((n) => ({ ...n }));
  const groups = nodes.filter((n) => n.shape === 'group');
  let changed = false;
  for (const id of ids) {
    const n = nodes.find((x) => x.id === id);
    if (!n || n.shape === 'group') continue;
    const c = center(boxOf(n));
    const g = groups.findLast((gr) => {
      const b = boxOf(gr);
      return c.x >= b.x && c.x <= b.x + b.w && c.y >= b.y && c.y <= b.y + b.h;
    });
    if ((g?.id ?? undefined) !== n.parent) {
      if (g) n.parent = g.id;
      else delete n.parent;
      changed = true;
    }
  }
  return changed || ids.length ? fitGroups({ ...doc, nodes }) : doc;
}

/** Ramka obejmuje wszystkie swoje węzły z marginesem (tylko rośnie, nie kurczy się). */
export function fitGroups(doc: DiagramDoc): DiagramDoc {
  const nodes = doc.nodes.map((n) => ({ ...n }));
  for (const g of nodes.filter((n) => n.shape === 'group')) {
    const kids = nodes.filter((n) => n.parent === g.id).map(boxOf);
    if (!kids.length) continue;
    const b = boxOf(g);
    const x0 = Math.min(b.x, ...kids.map((k) => k.x - GROUP_PAD.side));
    const y0 = Math.min(b.y, ...kids.map((k) => k.y - GROUP_PAD.top));
    const x1 = Math.max(b.x + b.w, ...kids.map((k) => k.x + k.w + GROUP_PAD.side));
    const y1 = Math.max(b.y + b.h, ...kids.map((k) => k.y + k.h + GROUP_PAD.bottom));
    Object.assign(g, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return { ...doc, nodes };
}

/** Następne wolne id: n1, n2… (jak na serwerze). */
export function nextId(doc: DiagramDoc, prefix: 'n' | 'e', taken: Set<string> = new Set()): string {
  const used = new Set([...doc.nodes.map((n) => n.id), ...doc.edges.map((e) => e.id), ...taken]);
  let i = 1;
  for (const id of used) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(id);
    if (m) i = Math.max(i, Number(m[1]) + 1);
  }
  while (used.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

/** Nowy węzeł o środku w punkcie p. */
export function makeNode(doc: DiagramDoc, shape: DiagramShape, p: XYPosition, label?: string): DiagramNode {
  const text = label ?? (shape === 'group' ? 'Ramka' : shape === 'text' ? 'Tekst' : SHAPE_LABELS[shape]);
  const size = shape === 'group' ? GROUP_SIZE : defaultNodeSize({ label: text, shape });
  return {
    id: nextId(doc, 'n'),
    label: text,
    shape,
    x: Math.round(p.x - size.w / 2),
    y: Math.round(p.y - size.h / 2),
    w: size.w,
    h: size.h,
  };
}

/** Usuwa węzły (z połączeniami i odpięciem dzieci ramek) i krawędzie. */
export function removeIds(doc: DiagramDoc, ids: ReadonlySet<string>): DiagramDoc {
  return {
    ...doc,
    nodes: doc.nodes
      .filter((n) => !ids.has(n.id))
      .map((n) => {
        if (n.parent && ids.has(n.parent)) {
          const { parent: _, ...rest } = n;
          return rest;
        }
        return n;
      }),
    edges: doc.edges.filter((e) => !ids.has(e.id) && !ids.has(e.from) && !ids.has(e.to)),
  };
}

/** Kopia zaznaczonych węzłów (z połączeniami między nimi) przesunięta o 24 px. */
export function duplicate(doc: DiagramDoc, ids: ReadonlySet<string>): { doc: DiagramDoc; ids: string[] } {
  const src = doc.nodes.filter((n) => ids.has(n.id));
  if (!src.length) return { doc, ids: [] };
  const map = new Map<string, string>();
  const taken = new Set<string>();
  const out = { ...doc, nodes: [...doc.nodes], edges: [...doc.edges] };
  for (const n of src) {
    const id = nextId(out, 'n', taken);
    taken.add(id);
    map.set(n.id, id);
  }
  for (const n of src) {
    const b = boxOf(n);
    const copy: DiagramNode = { ...n, id: map.get(n.id)!, x: b.x + 24, y: b.y + 24, w: b.w, h: b.h };
    if (n.parent && map.has(n.parent)) copy.parent = map.get(n.parent);
    out.nodes.push(copy);
  }
  for (const e of doc.edges.filter((x) => map.has(x.from) && map.has(x.to))) {
    const id = nextId(out, 'e', taken);
    taken.add(id);
    out.edges.push({ ...e, id, from: map.get(e.from)!, to: map.get(e.to)! });
  }
  return { doc: fitGroups(out), ids: [...map.values()] };
}

/** Węzeł połączony z danym, postawiony obok w kierunku przepływu, bez nachodzenia na inne. */
export function addConnected(doc: DiagramDoc, fromId: string): { doc: DiagramDoc; id: string } | null {
  const from = doc.nodes.find((n) => n.id === fromId);
  if (!from || from.shape === 'group') return null;
  const b = boxOf(from);
  const shape = from.shape === 'diamond' || from.shape === 'text' ? 'rect' : from.shape;
  const n = makeNode(doc, shape, { x: 0, y: 0 }, 'Nowy krok');
  if (from.shape === 'task') n.label = 'Nowe zadanie';
  const nb = boxOf(n);
  const lr = doc.direction === 'LR';
  n.x = lr ? b.x + b.w + 60 : Math.round(b.x + b.w / 2 - nb.w / 2);
  n.y = lr ? Math.round(b.y + b.h / 2 - nb.h / 2) : b.y + b.h + 50;
  const others = doc.nodes.filter((x) => x.shape !== 'group').map(boxOf);
  for (let i = 0; i < 30 && others.some((o) => overlap(o, boxOf(n), 12)); i++) {
    if (lr) n.y = (n.y ?? 0) + nb.h + 20;
    else n.x = (n.x ?? 0) + nb.w + 20;
  }
  if (from.parent) n.parent = from.parent;
  const id = n.id;
  const e: DiagramEdge = { id: nextId({ ...doc, nodes: [...doc.nodes, n] }, 'e'), from: fromId, to: id };
  return { doc: fitGroups({ ...doc, nodes: [...doc.nodes, n], edges: [...doc.edges, e] }), id };
}

const overlap = (a: Box, b: Box, m = 0) =>
  a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;

/** Etykieta węzła zmienia rozmiar tylko, jeśli węzeł miał rozmiar domyślny. */
export function relabel(n: DiagramNode, label: string): DiagramNode {
  return refit(n, { ...n, label });
}

/** Zmiana kształtu: węzeł o domyślnym rozmiarze dostaje domyślny rozmiar nowego kształtu. */
export function reshape(n: DiagramNode, shape: DiagramNode['shape']): DiagramNode {
  if (shape === 'group' || n.shape === 'group') return { ...n, shape };
  const next = refit(n, { ...n, shape });
  if (shape !== 'task') return next;
  // Karta zadania potrzebuje miejsca na klucz, status i tytuł.
  const min = defaultNodeSize(next);
  const b = boxOf(next);
  const w = Math.max(b.w, min.w);
  const h = Math.max(b.h, min.h);
  if (w === b.w && h === b.h) return next;
  return { ...next, x: Math.round(b.x - (w - b.w) / 2), y: Math.round(b.y - (h - b.h) / 2), w, h };
}

function refit(n: DiagramNode, next: DiagramNode): DiagramNode {
  if (n.shape === 'group') return next;
  const before = defaultNodeSize(n);
  const fixed = n.w !== undefined && (n.w !== before.w || n.h !== before.h);
  if (fixed) return next;
  const after = defaultNodeSize(next);
  const b = boxOf(n);
  // Środek zostaje w miejscu.
  return {
    ...next,
    x: Math.round(b.x + (b.w - after.w) / 2),
    y: Math.round(b.y + (b.h - after.h) / 2),
    w: after.w,
    h: after.h,
  };
}

export const linkKey = (n: DiagramNode): string | null =>
  n.link ? ('task' in n.link ? n.link.task : 'note' in n.link ? n.link.note : null) : null;
