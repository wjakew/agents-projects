'use client';

import type { TaskStatus } from '@ap/shared';
import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  getSmoothStepPath,
  Handle,
  type NodeProps,
  NodeResizer,
  Position,
} from '@xyflow/react';
import { createContext, memo, useContext, useEffect, useRef, useState } from 'react';
import { cx } from '../ui';
import { StatusLozenge } from '../work';
import { colorOf, type DiagramFlowEdge, linkKey, type ShapeFlowNode } from './model';

/** Akcje edytora dostępne z wnętrza węzła (edycja etykiety, otwarcie zadania). */
export type EditorApi = {
  readOnly: boolean;
  editing: string | null;
  setEditing: (id: string | null) => void;
  commitLabel: (id: string, label: string) => void;
  openLink: (key: string) => void;
  onResizeStart: () => void;
  /** Obrysy: zmiana agenta na żywo albo podgląd różnic z historii. */
  marks: FlowMarks;
};

/** agent: zmiana agenta na żywo; add / chg / del: podgląd różnic (dodane, zmienione, usunięte). */
export type FlowMark = 'agent' | 'add' | 'chg' | 'del';
export type FlowMarks = {
  nodes: Readonly<Record<string, FlowMark>>;
  edges: Readonly<Record<string, FlowMark>>;
};
export const NO_MARKS: FlowMarks = { nodes: {}, edges: {} };
const MARK_CLS: Record<FlowMark, string> = {
  agent: 'outline-2 outline-offset-4 outline-agent',
  add: 'outline-2 outline-offset-4 outline-green',
  chg: 'outline-2 outline-offset-4 outline-amber',
  del: 'opacity-50 outline-2 outline-offset-4 outline-dashed outline-red',
};
export const MARK_COLOR: Record<FlowMark, string> = {
  agent: 'var(--agent)',
  add: 'var(--green)',
  chg: 'var(--amber)',
  del: 'var(--red)',
};
export const EditorCtx = createContext<EditorApi | null>(null);
const useEditor = () => useContext(EditorCtx)!;

const HANDLES: [string, Position][] = [
  ['t', Position.Top],
  ['r', Position.Right],
  ['b', Position.Bottom],
  ['l', Position.Left],
];

function LabelEditor({ id, value, align }: { id: string; value: string; align: 'center' | 'left' }) {
  const ed = useEditor();
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const done = (save: boolean) => {
    if (save && v.trim() && v !== value) ed.commitLabel(id, v.trim());
    ed.setEditing(null);
  };
  return (
    <textarea
      ref={ref}
      value={v}
      aria-label="Etykieta"
      rows={Math.min(4, v.split('\n').length)}
      maxLength={200}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          done(true);
        }
        if (e.key === 'Escape') done(false);
      }}
      className={cx(
        'nodrag nowheel nopan w-full resize-none rounded-sm bg-bg/80 px-1 text-[13px] leading-[18px] text-ink outline outline-blue',
        align === 'center' ? 'text-center' : 'text-left',
      )}
    />
  );
}

function Label({ id, text, align = 'center' }: { id: string; text: string; align?: 'center' | 'left' }) {
  const ed = useEditor();
  if (ed.editing === id) return <LabelEditor id={id} value={text} align={align} />;
  return (
    <span className="line-clamp-5 leading-[18px] break-words whitespace-pre-line" title={text}>
      {text}
    </span>
  );
}

/** Tło kształtu w SVG: rozciąga się do rozmiaru węzła, kolory z tokenów --dg-*. */
function ShapeBg({
  shape,
  w,
  h,
  color,
  selected,
}: {
  shape: string;
  w: number;
  h: number;
  color: string;
  selected: boolean;
}) {
  const st = {
    fill: `var(--dg-${color}-bg)`,
    stroke: selected ? 'var(--blue)' : `var(--dg-${color})`,
    strokeWidth: selected ? 2 : 1.5,
  };
  const i = 1;
  switch (shape) {
    case 'rounded':
      return <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={Math.min(18, h / 2)} style={st} />;
    case 'diamond':
      return <path d={`M${w / 2} ${i}L${w - i} ${h / 2}L${w / 2} ${h - i}L${i} ${h / 2}Z`} style={st} />;
    case 'ellipse':
      return <ellipse cx={w / 2} cy={h / 2} rx={w / 2 - i} ry={h / 2 - i} style={st} />;
    case 'cylinder': {
      const r = Math.min(12, h / 5);
      return (
        <>
          <path
            d={`M${i} ${r}V${h - r}A${w / 2 - i} ${r} 0 0 0 ${w - i} ${h - r}V${r}A${w / 2 - i} ${r} 0 0 0 ${i} ${r}Z`}
            style={st}
          />
          <path d={`M${i} ${r}A${w / 2 - i} ${r} 0 0 0 ${w - i} ${r}`} style={{ ...st, fill: 'none' }} />
        </>
      );
    }
    case 'note':
      return (
        <>
          <path d={`M${i} ${i}H${w - i}V${h - 14}L${w - 14} ${h - i}H${i}Z`} style={st} />
          <path
            d={`M${w - i} ${h - 14}H${w - 14}V${h - i}`}
            style={{ ...st, fill: 'none', strokeWidth: 1.2 }}
          />
        </>
      );
    case 'text':
      return selected ? (
        <rect
          x={i}
          y={i}
          width={w - 2}
          height={h - 2}
          rx={3}
          style={{ fill: 'none', stroke: 'var(--blue)', strokeDasharray: '4 3' }}
        />
      ) : null;
    default:
      return <rect x={i} y={i} width={w - 2 * i} height={h - 2 * i} rx={4} style={st} />;
  }
}

function ShapeNodeView({ id, data, selected, width, height }: NodeProps<ShapeFlowNode>) {
  const ed = useEditor();
  const n = data.node;
  const w = width ?? 120;
  const h = height ?? 56;
  const mark = ed.marks.nodes[id];
  const resizer = !ed.readOnly ? (
    <NodeResizer
      isVisible={selected}
      minWidth={n.shape === 'group' ? 120 : 40}
      minHeight={n.shape === 'group' ? 80 : 28}
      onResizeStart={ed.onResizeStart}
      lineStyle={{ borderColor: 'var(--blue)' }}
      handleStyle={{
        width: 7,
        height: 7,
        borderRadius: 1,
        background: 'var(--bg)',
        border: '1.5px solid var(--blue)',
      }}
    />
  ) : null;

  if (n.shape === 'group')
    return (
      <div
        className={cx(
          'relative h-full w-full rounded-md border-[1.5px] border-dashed text-left',
          selected ? 'border-blue bg-blue/5' : 'border-sub/60 bg-ink/[0.025]',
          mark && MARK_CLS[mark],
        )}
      >
        {resizer}
        <div className="absolute top-1.5 right-2 left-2.5 text-xs font-semibold text-sub">
          <Label id={id} text={n.label} align="left" />
        </div>
      </div>
    );

  const handles = HANDLES.map(([hid, pos]) => (
    <Handle key={hid} id={hid} type="source" position={pos} isConnectable={!ed.readOnly} />
  ));

  if (n.shape === 'task') {
    const key = linkKey(n);
    return (
      <div
        className={cx(
          'relative flex h-full w-full flex-col overflow-hidden rounded border bg-bg text-left shadow-[0_1px_2px_rgba(9,30,66,.12)]',
          selected ? 'border-blue ring-1 ring-blue' : 'border-line',
          mark && MARK_CLS[mark],
        )}
      >
        {resizer}
        <span className="absolute inset-y-0 left-0 w-1 bg-blue" aria-hidden />
        <div className="flex items-center gap-2 py-1.5 pr-2 pl-3.5">
          {key ? (
            <button
              type="button"
              className="nodrag cursor-pointer text-[11px] font-semibold text-sub hover:text-blue hover:underline"
              onClick={(e) => {
                e.stopPropagation();
                ed.openLink(key);
              }}
              title={`Otwórz ${key}`}
            >
              {key}
            </button>
          ) : (
            <span className="text-[11px] font-semibold text-sub">Zadanie</span>
          )}
          <span className="flex-1" />
          {data.ref?.status ? <StatusLozenge status={data.ref.status as TaskStatus} /> : null}
        </div>
        <div className="min-h-0 flex-1 pr-2 pb-1.5 pl-3.5 text-[13px]">
          <Label id={id} text={n.label || data.ref?.title || ''} align="left" />
        </div>
        {handles}
      </div>
    );
  }

  const color = colorOf(n);
  const inset = n.shape === 'diamond' ? 'px-[18%]' : n.shape === 'ellipse' ? 'px-[12%]' : 'px-2';
  return (
    <div className={cx('relative h-full w-full', mark && cx('rounded', MARK_CLS[mark]))}>
      {resizer}
      <svg className="absolute inset-0 overflow-visible" width={w} height={h} aria-hidden>
        <ShapeBg shape={n.shape} w={w} h={h} color={color} selected={selected} />
      </svg>
      <div
        className={cx(
          'relative flex h-full w-full items-center justify-center',
          inset,
          n.shape === 'cylinder' && 'pt-2',
        )}
      >
        <Label id={id} text={n.label} />
        {n.link && linkKey(n) ? (
          <button
            type="button"
            title={`Otwórz ${linkKey(n)}`}
            onClick={(e) => {
              e.stopPropagation();
              ed.openLink(linkKey(n)!);
            }}
            className="nodrag absolute -top-2 -right-2 cursor-pointer rounded-[3px] border border-line bg-bg px-1 text-[10px] font-semibold text-sub shadow-sm hover:text-blue"
          >
            {linkKey(n)}
          </button>
        ) : null}
      </div>
      {handles}
    </div>
  );
}

function DiagramEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<DiagramFlowEdge>) {
  const ed = useEditor();
  const [path, lx, ly] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 6,
    offset: 18,
  });
  const e = data?.edge;
  const mark = ed.marks.edges[id];
  const dash = e?.style === 'dashed' || mark === 'del' ? '6 4' : undefined;
  const color = mark ? MARK_COLOR[mark] : selected ? 'var(--blue)' : 'var(--sub)';
  const arrow = e?.arrow ?? 'end';
  // Grot w tym samym <svg> co krawędź: Chrome nie rysuje markerów z innego elementu svg.
  const mid = `dgm-${id}`;
  return (
    <>
      {arrow !== 'none' ? (
        <defs>
          <marker
            id={mid}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 1L9 5L0 9z" style={{ fill: color }} />
          </marker>
        </defs>
      ) : null}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={arrow !== 'none' ? `url(#${mid})` : undefined}
        markerStart={arrow === 'both' ? `url(#${mid})` : undefined}
        interactionWidth={14}
        style={{
          stroke: color,
          strokeWidth: selected || mark ? 2.2 : 1.6,
          strokeDasharray: dash,
          opacity: mark === 'del' ? 0.55 : undefined,
        }}
      />
      {e?.label ? (
        <EdgeLabelRenderer>
          <div
            className={cx(
              'nodrag nopan pointer-events-auto absolute max-w-[220px] rounded-[3px] bg-bg px-1.5 text-center text-[11.5px] leading-[18px] text-sub',
              selected && 'text-blue ring-1 ring-blue',
            )}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
          >
            {e.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const nodeTypes = { shape: memo(ShapeNodeView) };
export const edgeTypes = { diagram: memo(DiagramEdgeView) };
