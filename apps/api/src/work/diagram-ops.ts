import type { DiagramOp } from '@ap/shared';

const OP_NAMES: Record<DiagramOp['op'], string> = {
  add_node: 'dodanie węzła',
  update_node: 'zmiana węzła',
  remove_node: 'usunięcie węzła',
  add_edge: 'dodanie połączenia',
  update_edge: 'zmiana połączenia',
  remove_edge: 'usunięcie połączenia',
  set_direction: 'zmiana kierunku',
};

/** Krótki opis operacji: „dodanie węzła ×2, dodanie połączenia”. */
export function describeOps(ops: DiagramOp[]): string {
  const counts = new Map<string, number>();
  for (const o of ops) counts.set(OP_NAMES[o.op], (counts.get(OP_NAMES[o.op]) ?? 0) + 1);
  return [...counts].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)).join(', ');
}
