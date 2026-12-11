import {
  type DiagramColor,
  type DiagramDoc,
  type DiagramEdge,
  type DiagramNode,
  type DiagramRefDto,
  defaultNodeColor,
  defaultNodeSize,
} from '@ap/shared';

/*
 * Renderer SVG po stronie serwera (ADR-017): miniatury i podgląd dla agentów z wizją. Pozycje są
 * już policzone przez układ, więc to proste rysowanie. Kolory jasnego motywu (SVG bez CSS aplikacji),
 * cały tekst przechodzi przez esc(), a dokument nie zawiera skryptów ani odnośników zewnętrznych.
 */

const PALETTE: Record<DiagramColor, { stroke: string; fill: string }> = {
  blue: { stroke: '#0055cc', fill: '#e9f2ff' },
  green: { stroke: '#216e4e', fill: '#dcfff1' },
  red: { stroke: '#ae2e24', fill: '#ffeceb' },
  orange: { stroke: '#a54800', fill: '#fff3eb' },
  purple: { stroke: '#5e4db2', fill: '#f3f0ff' },
  teal: { stroke: '#206a83', fill: '#e7f9ff' },
  grey: { stroke: '#44546f', fill: '#f1f2f4' },
  yellow: { stroke: '#7f5f01', fill: '#fff7d6' },
};
const INK = '#172b4d';
const SUB = '#5b6880';
const LINE = '#dfe1e6';
const FONT = 'Inter,system-ui,-apple-system,Segoe UI,sans-serif';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const r1 = (n: number) => Math.round(n * 10) / 10;

type Box = { x: number; y: number; w: number; h: number };
const boxOf = (n: DiagramNode): Box => {
  const s = n.shape === 'group' ? { w: 240, h: 140 } : defaultNodeSize(n);
  return { x: n.x ?? 0, y: n.y ?? 0, w: n.w ?? s.w, h: n.h ?? s.h };
};

function wrap(label: string, width: number): string[] {
  const max = Math.max(4, Math.floor((width - 16) / 7.2));
  const out: string[] = [];
  for (const para of label.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      if (`${line} ${word}`.trim().length > max && line) {
        out.push(line);
        line = word;
      } else line = `${line} ${word}`.trim();
    }
    out.push(line);
  }
  if (out.length > 5) return [...out.slice(0, 4), `${out[4]}…`];
  return out;
}

function text(lines: string[], cx: number, cy: number, anchor: 'middle' | 'start' = 'middle'): string {
  const y0 = cy - ((lines.length - 1) * 16) / 2;
  return lines
    .map(
      (l, i) =>
        `<text x="${r1(cx)}" y="${r1(y0 + i * 16)}" text-anchor="${anchor}" dominant-baseline="central" font-size="13" fill="${INK}">${esc(l)}</text>`,
    )
    .join('');
}

const STATUS: Record<string, { label: string; fg: string; bg: string }> = {
  todo: { label: 'DO ZROBIENIA', fg: SUB, bg: '#f1f2f4' },
  in_progress: { label: 'W TOKU', fg: '#0c66e4', bg: '#e9f2ff' },
  in_review: { label: 'DO PRZEGLĄDU', fg: '#7f5f01', bg: '#fff7d6' },
  done: { label: 'GOTOWE', fg: '#216e4e', bg: '#dcfff1' },
};

function nodeSvg(n: DiagramNode, refs: Record<string, DiagramRefDto>): string {
  const { x, y, w, h } = boxOf(n);
  const c = PALETTE[n.color ?? defaultNodeColor(n.shape)];
  const st = `fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.5"`;
  switch (n.shape) {
    case 'group':
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="rgba(9,30,66,0.025)" stroke="${SUB}" stroke-dasharray="5 4"/><text x="${x + 10}" y="${y + 18}" font-size="12" font-weight="600" fill="${SUB}">${esc(n.label)}</text></g>`;
    case 'task': {
      const key = n.link && 'task' in n.link ? n.link.task : null;
      const ref = key ? refs[key] : undefined;
      const s = ref?.status ? STATUS[ref.status] : undefined;
      const badge = s
        ? `<rect x="${x + w - 92}" y="${y + 9}" width="82" height="16" rx="3" fill="${s.bg}"/><text x="${x + w - 51}" y="${y + 17}" text-anchor="middle" dominant-baseline="central" font-size="9" font-weight="700" fill="${s.fg}">${s.label}</text>`
        : '';
      const lines = wrap(n.label || ref?.title || '', w - 10).slice(
        0,
        Math.max(1, Math.floor((h - 34) / 16)),
      );
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#ffffff" stroke="${LINE}" stroke-width="1.2"/><rect x="${x}" y="${y}" width="4" height="${h}" rx="2" fill="#0c66e4"/><text x="${x + 14}" y="${y + 17}" dominant-baseline="central" font-size="11" font-weight="600" fill="${SUB}">${esc(key ?? 'Zadanie')}</text>${badge}${lines.map((l, i) => `<text x="${x + 14}" y="${y + 40 + i * 16}" dominant-baseline="central" font-size="13" fill="${INK}">${esc(l)}</text>`).join('')}</g>`;
    }
    case 'rounded':
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(18, h / 2)}" ${st}/>${text(wrap(n.label, w), x + w / 2, y + h / 2)}</g>`;
    case 'diamond':
      return `<g><path d="M${x + w / 2} ${y}L${x + w} ${y + h / 2}L${x + w / 2} ${y + h}L${x} ${y + h / 2}Z" ${st}/>${text(wrap(n.label, w * 0.7), x + w / 2, y + h / 2)}</g>`;
    case 'ellipse':
      return `<g><ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${st}/>${text(wrap(n.label, w * 0.85), x + w / 2, y + h / 2)}</g>`;
    case 'cylinder': {
      const r = Math.min(12, h / 5);
      return `<g><path d="M${x} ${y + r}V${y + h - r}A${w / 2} ${r} 0 0 0 ${x + w} ${y + h - r}V${y + r}A${w / 2} ${r} 0 0 0 ${x} ${y + r}Z" ${st}/><path d="M${x} ${y + r}A${w / 2} ${r} 0 0 0 ${x + w} ${y + r}" fill="none" stroke="${c.stroke}" stroke-width="1.5"/>${text(wrap(n.label, w), x + w / 2, y + h / 2 + r / 2)}</g>`;
    }
    case 'note':
      return `<g><path d="M${x} ${y}H${x + w}V${y + h - 14}L${x + w - 14} ${y + h}H${x}Z" ${st}/><path d="M${x + w} ${y + h - 14}H${x + w - 14}V${y + h}" fill="none" stroke="${c.stroke}" stroke-width="1.2"/>${text(wrap(n.label, w), x + w / 2, y + h / 2)}</g>`;
    case 'text':
      return `<g>${text(wrap(n.label, w), x + w / 2, y + h / 2)}</g>`;
    default:
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" ${st}/>${text(wrap(n.label, w), x + w / 2, y + h / 2)}</g>`;
  }
}

/** Łamana pod kątem prostym między bokami węzłów; punkt etykiety w połowie. */
export function edgeRoute(a: Box, b: Box): { d: string; lx: number; ly: number } {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const bx = b.x + b.w / 2;
  const by = b.y + b.h / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const horizontal =
    Math.abs(dx) >= Math.abs(dy) * 0.9 && (dx > 0 ? b.x > a.x + a.w - 10 : a.x > b.x + b.w - 10);
  if (horizontal) {
    const x1 = dx > 0 ? a.x + a.w : a.x;
    const x2 = dx > 0 ? b.x : b.x + b.w;
    const mx = (x1 + x2) / 2;
    return { d: `M${r1(x1)} ${r1(ay)}H${r1(mx)}V${r1(by)}H${r1(x2)}`, lx: mx, ly: (ay + by) / 2 };
  }
  const y1 = dy > 0 ? a.y + a.h : a.y;
  const y2 = dy > 0 ? b.y : b.y + b.h;
  const my = (y1 + y2) / 2;
  return { d: `M${r1(ax)} ${r1(y1)}V${r1(my)}H${r1(bx)}V${r1(y2)}`, lx: (ax + bx) / 2, ly: my };
}

function edgeSvg(e: DiagramEdge, nodes: Map<string, DiagramNode>): string {
  const a = nodes.get(e.from);
  const b = nodes.get(e.to);
  if (!a || !b) return '';
  const p = edgeRoute(boxOf(a), boxOf(b));
  const arrow = e.arrow ?? 'end';
  const marks = `${arrow !== 'none' ? ' marker-end="url(#ar)"' : ''}${arrow === 'both' ? ' marker-start="url(#ar)"' : ''}`;
  const dash = e.style === 'dashed' ? ' stroke-dasharray="6 4"' : '';
  let label = '';
  if (e.label) {
    const w = Math.min(220, e.label.length * 6.4 + 12);
    label = `<rect x="${r1(p.lx - w / 2)}" y="${r1(p.ly - 9)}" width="${r1(w)}" height="18" rx="3" fill="#ffffff"/><text x="${r1(p.lx)}" y="${r1(p.ly)}" text-anchor="middle" dominant-baseline="central" font-size="11.5" fill="${SUB}">${esc(e.label)}</text>`;
  }
  return `<g><path d="${p.d}" fill="none" stroke="${SUB}" stroke-width="1.6"${dash}${marks}/>${label}</g>`;
}

/** Cały diagram jako samodzielny dokument SVG. */
export function renderDiagramSvg(
  doc: DiagramDoc,
  opts: { title?: string; refs?: Record<string, DiagramRefDto>; pad?: number } = {},
): string {
  const refs = opts.refs ?? {};
  const pad = opts.pad ?? 24;
  const boxes = doc.nodes.map(boxOf);
  const x0 = boxes.length ? Math.min(...boxes.map((b) => b.x)) - pad : 0;
  const y0 = boxes.length ? Math.min(...boxes.map((b) => b.y)) - pad : 0;
  const w = boxes.length ? Math.max(...boxes.map((b) => b.x + b.w)) + pad - x0 : 320;
  const h = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) + pad - y0 : 160;
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const body = [
    ...doc.nodes.filter((n) => n.shape === 'group').map((n) => nodeSvg(n, refs)),
    ...doc.edges.map((e) => edgeSvg(e, nodes)),
    ...doc.nodes.filter((n) => n.shape !== 'group').map((n) => nodeSvg(n, refs)),
  ].join('');
  const empty = doc.nodes.length
    ? ''
    : `<text x="160" y="80" text-anchor="middle" dominant-baseline="central" font-size="13" fill="${SUB}">Pusty diagram</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r1(x0)} ${r1(y0)} ${r1(w)} ${r1(h)}" width="${Math.ceil(w)}" height="${Math.ceil(h)}" font-family="${FONT}" role="img"><title>${esc(opts.title ?? 'Diagram')}</title><defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" fill="${SUB}"/></marker></defs><rect x="${r1(x0)}" y="${r1(y0)}" width="${r1(w)}" height="${r1(h)}" fill="#ffffff"/>${body}${empty}</svg>`;
}
