'use client';

import type { DiagramShape } from '@ap/shared';
import { cx } from '../ui';
import { SHAPE_LABELS } from './model';

const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 } as const;

/** Ikona kształtu 18×18 (paleta, inspektor). */
export function ShapeIcon({ shape }: { shape: DiagramShape }) {
  const body = (() => {
    switch (shape) {
      case 'rounded':
        return <rect x="2" y="5" width="14" height="8" rx="4" {...s} />;
      case 'diamond':
        return <path d="M9 2.5L15.5 9L9 15.5L2.5 9Z" {...s} />;
      case 'ellipse':
        return <ellipse cx="9" cy="9" rx="7" ry="5" {...s} />;
      case 'cylinder':
        return (
          <>
            <path d="M3.5 5v8c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V5" {...s} />
            <ellipse cx="9" cy="5" rx="5.5" ry="2.3" {...s} />
          </>
        );
      case 'note':
        return (
          <>
            <path d="M3 3h12v8.5L11.5 15H3z" {...s} />
            <path d="M15 11.5h-3.5V15" {...s} />
          </>
        );
      case 'text':
        return <path d="M4 4h10M9 4v10.5" {...s} />;
      case 'task':
        return (
          <>
            <rect x="2" y="4" width="14" height="10" rx="1.5" {...s} />
            <path d="M4.5 4v10" stroke="currentColor" strokeWidth={2.2} />
            <path d="M7 8h6M7 11h4" {...s} />
          </>
        );
      case 'group':
        return <rect x="2" y="3" width="14" height="12" rx="1.5" {...s} strokeDasharray="2.5 2" />;
      default:
        return <rect x="2" y="4.5" width="14" height="9" rx="1" {...s} />;
    }
  })();
  return (
    <svg viewBox="0 0 18 18" width={18} height={18} aria-hidden className="shrink-0">
      {body}
    </svg>
  );
}

const SHORTCUT: Partial<Record<DiagramShape, string>> = { rect: 'R', ellipse: 'O', diamond: 'D', text: 'T' };
const ORDER: DiagramShape[] = ['rect', 'rounded', 'diamond', 'ellipse', 'cylinder', 'note', 'text', 'task'];
export const DRAG_TYPE = 'application/x-ap-diagram-shape';

/** Paleta kształtów: klik dodaje na środku widoku, przeciągnięcie stawia w miejscu upuszczenia. */
export function Palette({ onAdd }: { onAdd: (shape: DiagramShape) => void }) {
  const item = (shape: DiagramShape) => {
    const k = SHORTCUT[shape];
    const label = `${SHAPE_LABELS[shape]}${k ? ` (${k})` : ''}`;
    return (
      <button
        key={shape}
        type="button"
        draggable
        title={label}
        aria-label={`Dodaj: ${label}`}
        onClick={() => onAdd(shape)}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, shape);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        className={cx(
          'grid size-9 cursor-grab place-items-center rounded-md text-sub transition hover:bg-hover hover:text-ink active:cursor-grabbing',
        )}
      >
        <ShapeIcon shape={shape} />
      </button>
    );
  };
  return (
    <div
      role="toolbar"
      aria-label="Kształty"
      aria-orientation="vertical"
      className="flex w-12 shrink-0 flex-col items-center gap-0.5 border-r border-line bg-side py-2"
    >
      {ORDER.map(item)}
      <hr className="my-1 w-6 border-line" />
      {item('group')}
    </div>
  );
}
