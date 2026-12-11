import { type DiagramDoc, type DiagramLayoutMode, type DiagramNode, defaultNodeSize } from '@ap/shared';
import ELK, { type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk.bundled.js';

/*
 * Układ diagramu (ADR-017). „all”: ELK layered od nowa. „new” i „none”: istniejące pozycje zostają,
 * a węzły bez pozycji stają obok połączonego sąsiada (albo wskazanego przez near), bez nakładania.
 * Ramki dopasowują się do swoich węzłów.
 */

const elk = new ELK();
/** Odstęp między warstwami (w kierunku diagramu) i między sąsiadami. */
const GAP = 70;
const SPACING = 40;
const GROUP_PAD = { top: 40, left: 24, bottom: 20, right: 24 };
const EMPTY_GROUP = { w: 240, h: 140 };

type Rect = { x: number; y: number; w: number; h: number };
type Placed = DiagramNode & Rect;

const placed = (n: DiagramNode): n is Placed =>
  n.x !== undefined && n.y !== undefined && n.w !== undefined && n.h !== undefined;
const overlaps = (a: Rect, b: Rect, pad = SPACING / 2) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

function withSizes(d: DiagramDoc): void {
  for (const n of d.nodes) {
    if (n.shape === 'group' || (n.w !== undefined && n.h !== undefined)) continue;
    const s = defaultNodeSize(n);
    n.w ??= s.w;
    n.h ??= s.h;
  }
}

/** Ramki obejmują swoje węzły; pusta ramka dostaje rozmiar domyślny. */
export function fitGroups(d: DiagramDoc): void {
  for (const g of d.nodes.filter((n) => n.shape === 'group')) {
    const kids = d.nodes.filter((n): n is Placed => n.parent === g.id && placed(n));
    if (kids.length) {
      const x0 = Math.min(...kids.map((k) => k.x)) - GROUP_PAD.left;
      const y0 = Math.min(...kids.map((k) => k.y)) - GROUP_PAD.top;
      const x1 = Math.max(...kids.map((k) => k.x + k.w)) + GROUP_PAD.right;
      const y1 = Math.max(...kids.map((k) => k.y + k.h)) + GROUP_PAD.bottom;
      Object.assign(g, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    } else {
      g.w ??= EMPTY_GROUP.w;
      g.h ??= EMPTY_GROUP.h;
      if (g.x === undefined || g.y === undefined) {
        const b = bounds(d.nodes.filter((n): n is Placed => n !== g && placed(n)));
        g.x = b ? b.x + b.w + GAP : 20;
        g.y = b ? b.y : 20;
      }
    }
  }
}

function bounds(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  return {
    x: x0,
    y: y0,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x0,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y0,
  };
}

async function layoutAll(d: DiagramDoc): Promise<void> {
  const lr = d.direction === 'LR';
  const leaf = (n: DiagramNode): ElkNode => ({ id: n.id, width: n.w, height: n.h });
  const groups = d.nodes.filter((n) => n.shape === 'group');
  const children: ElkNode[] = [
    ...groups.map((g): ElkNode => {
      const kids = d.nodes.filter((n) => n.parent === g.id);
      return kids.length
        ? {
            id: g.id,
            layoutOptions: {
              'elk.padding': `[top=${GROUP_PAD.top},left=${GROUP_PAD.left},bottom=${GROUP_PAD.bottom},right=${GROUP_PAD.right}]`,
            },
            children: kids.map(leaf),
          }
        : { id: g.id, width: g.w ?? EMPTY_GROUP.w, height: g.h ?? EMPTY_GROUP.h };
    }),
    ...d.nodes.filter((n) => n.shape !== 'group' && !n.parent).map(leaf),
  ];
  const edges: ElkExtendedEdge[] = d.edges.map((e) => ({
    id: e.id,
    sources: [e.from],
    targets: [e.to],
    labels: e.label ? [{ text: e.label, width: Math.min(220, e.label.length * 6.5 + 12), height: 18 }] : [],
  }));
  const res = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': lr ? 'RIGHT' : 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': String(SPACING),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(GAP),
      'elk.spacing.edgeLabel': '6',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children,
    edges,
  });
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const walk = (ns: ElkNode[] | undefined, ox: number, oy: number) => {
    for (const r of ns ?? []) {
      const n = byId.get(r.id);
      const x = ox + (r.x ?? 0);
      const y = oy + (r.y ?? 0);
      if (n) Object.assign(n, { x, y, w: r.width ?? n.w, h: r.height ?? n.h });
      walk(r.children, x, y);
    }
  };
  walk(res.children, 0, 0);
}

/** Węzły bez pozycji: obok sąsiada w kierunku diagramu, przesuwane w poprzek, aż nie nachodzą. */
function placeMissing(d: DiagramDoc, near: Record<string, string>): void {
  const lr = d.direction === 'LR';
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const obstacles = (self: DiagramNode): Rect[] => {
    const rects: Rect[] = d.nodes.filter(
      (n): n is Placed => n.shape !== 'group' && n.id !== self.id && placed(n),
    );
    // Cudze ramki też są przeszkodą (własna rośnie razem z węzłem).
    for (const g of d.nodes.filter((n) => n.shape === 'group' && n.id !== self.parent)) {
      const b = bounds(d.nodes.filter((n): n is Placed => n.parent === g.id && placed(n)));
      if (b)
        rects.push({
          x: b.x - GROUP_PAD.left,
          y: b.y - GROUP_PAD.top,
          w: b.w + GROUP_PAD.left + GROUP_PAD.right,
          h: b.h + GROUP_PAD.top + GROUP_PAD.bottom,
        });
    }
    return rects;
  };
  const settle = (n: DiagramNode, x: number, y: number) => {
    const w = n.w!;
    const h = n.h!;
    const others = obstacles(n);
    const step = (lr ? h : w) + SPACING;
    for (let i = 0; i < 60; i++) {
      // 0, +1, −1, +2, −2… kroków w poprzek kierunku diagramu
      const k = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      const r = lr ? { x, y: y + k * step, w, h } : { x: x + k * step, y, w, h };
      if (!others.some((o) => overlaps(r, o))) {
        n.x = r.x;
        n.y = r.y;
        return;
      }
    }
    n.x = x;
    n.y = y;
  };
  const anchorOf = (n: DiagramNode): { a: Placed; after: boolean } | null => {
    const hint = near[n.id] ? byId.get(near[n.id]!) : undefined;
    if (hint && placed(hint)) return { a: hint, after: true };
    for (const e of d.edges) {
      const from = byId.get(e.from);
      if (e.to === n.id && from && placed(from)) return { a: from, after: true };
    }
    for (const e of d.edges) {
      const to = byId.get(e.to);
      if (e.from === n.id && to && placed(to)) return { a: to, after: false };
    }
    return null;
  };
  let pending = d.nodes.filter((n) => n.shape !== 'group' && (n.x === undefined || n.y === undefined));
  while (pending.length) {
    let progress = false;
    for (const n of pending) {
      const anchor = anchorOf(n);
      if (!anchor) continue;
      const { a, after } = anchor;
      const w = n.w!;
      const h = n.h!;
      if (lr) settle(n, after ? a.x + a.w + GAP : a.x - GAP - w, a.y + (a.h - h) / 2);
      else settle(n, a.x + (a.w - w) / 2, after ? a.y + a.h + GAP : a.y - GAP - h);
      progress = true;
    }
    pending = pending.filter((n) => n.x === undefined || n.y === undefined);
    if (!progress && pending.length) {
      // Bez sąsiada: pod diagramem (LR) albo z prawej (TB), w kolejce.
      const n = pending.shift()!;
      const b = bounds(d.nodes.filter((x): x is Placed => x !== n && placed(x))) ?? {
        x: 20,
        y: 20,
        w: 0,
        h: 0,
      };
      if (lr) settle(n, b.x, b.y + b.h + GAP);
      else settle(n, b.x + b.w + GAP, b.y);
    }
  }
}

/** Układa kopię dokumentu. near: nowy węzeł → węzeł, obok którego ma stanąć. */
export async function layoutDiagram(
  doc: DiagramDoc,
  mode: DiagramLayoutMode,
  near: Record<string, string> = {},
): Promise<DiagramDoc> {
  const d: DiagramDoc = structuredClone(doc);
  withSizes(d);
  const anyPlaced = d.nodes.some((n) => n.shape !== 'group' && placed(n));
  if (d.nodes.length && (mode === 'all' || !anyPlaced)) await layoutAll(d);
  else placeMissing(d, near);
  fitGroups(d);
  for (const n of d.nodes)
    for (const k of ['x', 'y', 'w', 'h'] as const) if (n[k] !== undefined) n[k] = Math.round(n[k]!);
  return d;
}
