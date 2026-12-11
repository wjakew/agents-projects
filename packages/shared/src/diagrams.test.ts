import { describe, expect, it } from 'vitest';
import {
  applyDiagramOps,
  createDiagramSchema,
  type DiagramDoc,
  DiagramOpError,
  defaultNodeSize,
  diagramDocSchema,
  diagramOpsSchema,
  diffDiagrams,
  MermaidError,
  parseMermaid,
  toMermaid,
} from './diagrams';

const base = (): DiagramDoc =>
  diagramDocSchema.parse({
    direction: 'LR',
    nodes: [
      { id: 'g', label: 'Backend', shape: 'group' },
      { id: 'a', label: 'API', parent: 'g', x: 0, y: 0, w: 120, h: 60 },
      { id: 'b', label: 'Baza', shape: 'cylinder', x: 200, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  }) as DiagramDoc;

describe('dokument diagramu', () => {
  it('odrzuca krawędź do nieistniejącego węzła i powtórzone id', () => {
    const r = diagramDocSchema.safeParse({
      nodes: [
        { id: 'a', label: 'A' },
        { id: 'a', label: 'B' },
      ],
      edges: [{ id: 'e', from: 'a', to: 'x' }],
    });
    expect(r.success).toBe(false);
    const msgs = r.error!.issues.map((i) => i.message);
    expect(msgs).toContain('Powtórzony identyfikator węzła „a”');
    expect(msgs).toContain('Połączenie „e”: nie ma węzła „x”');
  });

  it('nie pozwala łączyć ramek ani zagnieżdżać ramek', () => {
    const r = diagramDocSchema.safeParse({
      nodes: [
        { id: 'g', label: 'G', shape: 'group' },
        { id: 'h', label: 'H', shape: 'group', parent: 'g' },
        { id: 'a', label: 'A' },
      ],
      edges: [{ id: 'e', from: 'a', to: 'g' }],
    });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.message)).toEqual([
      'Ramka „h” nie może leżeć w innej ramce',
      'Połączenie „e”: nie można łączyć ramek („g”)',
    ]);
  });

  it('nie przyjmuje nieznanych pól ani doc razem z mermaid', () => {
    expect(diagramDocSchema.safeParse({ nodes: [{ id: 'a', label: 'A', foo: 1 }] }).success).toBe(false);
    const r = createDiagramSchema.safeParse({ title: 'X', doc: { nodes: [] }, mermaid: 'flowchart LR' });
    expect(r.error?.issues[0]?.message).toBe('Podaj doc albo mermaid, nie oba');
  });

  it('liczy domyślny rozmiar z etykiety i kształtu', () => {
    expect(defaultNodeSize({ label: 'A', shape: 'rect' })).toEqual({ w: 110, h: 56 });
    expect(defaultNodeSize({ label: 'Decyzja', shape: 'diamond' }).h).toBeGreaterThanOrEqual(90);
    const long = defaultNodeSize({ label: 'długa etykieta '.repeat(6), shape: 'rect' });
    expect(long.w).toBe(228);
    expect(long.h).toBeGreaterThan(56);
  });
});

describe('operacje', () => {
  it('dodaje węzeł z nadanym id i połączenie, zapamiętuje near', () => {
    const { doc, near } = applyDiagramOps(base(), [
      { op: 'add_node', label: 'Kolejka', near: 'a' },
      { op: 'add_edge', from: 'a', to: 'n1', label: 'zadanie' },
    ]);
    expect(doc.nodes.at(-1)).toEqual({ id: 'n1', label: 'Kolejka', shape: 'rect' });
    expect(doc.edges.at(-1)).toEqual({ id: 'e2', from: 'a', to: 'n1', label: 'zadanie' });
    expect(near).toEqual({ n1: 'a' });
  });

  it('usuwa węzeł razem z połączeniami, a ramka zwalnia dzieci', () => {
    let { doc } = applyDiagramOps(base(), [{ op: 'remove_node', id: 'b' }]);
    expect(doc.edges).toEqual([]);
    ({ doc } = applyDiagramOps(doc, [{ op: 'remove_node', id: 'g' }]));
    expect(doc.nodes).toEqual([{ id: 'a', label: 'API', shape: 'rect', x: 0, y: 0, w: 120, h: 60 }]);
  });

  it('null w update usuwa wartość', () => {
    const { ops } = diagramOpsSchema.parse({
      ops: [
        { op: 'update_node', id: 'a', parent: null, color: 'red', link: { task: 'web-4' } },
        { op: 'update_edge', id: 'e1', label: 'zapis', style: 'dashed' },
        { op: 'update_edge', id: 'e1', style: null },
      ],
    });
    const { doc } = applyDiagramOps(base(), ops);
    expect(doc.nodes[1]).toMatchObject({ id: 'a', color: 'red', link: { task: 'WEB-4' } });
    expect(doc.nodes[1]).not.toHaveProperty('parent');
    expect(doc.edges[0]).toEqual({ id: 'e1', from: 'a', to: 'b', label: 'zapis' });
  });

  it('błąd wskazuje operację, a dokument wejściowy zostaje nietknięty', () => {
    const doc = base();
    const run = () =>
      applyDiagramOps(doc, [
        { op: 'add_node', id: 'c', label: 'C' },
        { op: 'add_edge', from: 'c', to: 'g' },
      ]);
    expect(run).toThrow(DiagramOpError);
    try {
      run();
    } catch (e) {
      expect((e as DiagramOpError).index).toBe(1);
      expect((e as Error).message).toBe('Połączenie „e2”: nie można łączyć ramek („g”)');
    }
    expect(doc.nodes).toHaveLength(3);
  });

  it('schemat operacji zna tylko opisane operacje i limituje ich liczbę', () => {
    expect(diagramOpsSchema.safeParse({ ops: [{ op: 'explode' }] }).success).toBe(false);
    const many = Array.from({ length: 201 }, () => ({ op: 'set_direction', direction: 'TB' }));
    expect(diagramOpsSchema.safeParse({ ops: many }).error?.issues[0]?.message).toBe(
      'Najwyżej 200 operacji w jednym wywołaniu',
    );
    expect(diagramOpsSchema.parse({ ops: [{ op: 'remove_edge', id: 'e1' }] }).layout).toBe('new');
  });

  it('różnica wersji po identyfikatorach', () => {
    const a = base();
    const { doc: b } = applyDiagramOps(a, [
      { op: 'add_node', id: 'c', label: 'C' },
      { op: 'update_node', id: 'a', label: 'API v2' },
      { op: 'remove_edge', id: 'e1' },
    ]);
    expect(diffDiagrams(a, b)).toEqual({
      nodes: { added: ['c'], changed: ['a'], removed: [] },
      edges: { added: [], changed: [], removed: ['e1'] },
    });
  });
});

describe('Mermaid', () => {
  it('czyta kształty, etykiety krawędzi, łańcuchy, & i subgraph', () => {
    const { doc, warnings } = parseMermaid(`flowchart LR
      u((Klient)) -->|wypełnia| f(Formularz)
      f --> v{Dane poprawne?}
      v -- tak --> api[POST /contact]
      v -.->|nie| err["Pokaż [błędy]"]
      subgraph be [Backend]
        api --> crm[Integracja z CRM] --> db[(Baza leadów)]
      end
      a1 & a2 --- api
      x <--> y
      %% task: crm WEB-42
      %% color: db teal
      %% shape: err note`);
    expect(warnings).toEqual([]);
    expect(doc.direction).toBe('LR');
    const byId = Object.fromEntries(doc.nodes.map((n) => [n.id, n]));
    expect(byId.u).toMatchObject({ shape: 'ellipse', label: 'Klient' });
    expect(byId.f).toMatchObject({ shape: 'rounded' });
    expect(byId.v).toMatchObject({ shape: 'diamond', label: 'Dane poprawne?' });
    expect(byId.err).toMatchObject({ shape: 'note', label: 'Pokaż [błędy]' });
    expect(byId.be).toMatchObject({ shape: 'group', label: 'Backend' });
    expect(byId.crm).toMatchObject({ shape: 'task', parent: 'be', link: { task: 'WEB-42' } });
    expect(byId.db).toMatchObject({ shape: 'cylinder', parent: 'be', color: 'teal' });
    expect(byId.api!.parent).toBe('be');
    const edges = doc.edges.map((e) => [e.from, e.to, e.label ?? '', e.style ?? '', e.arrow ?? '']);
    expect(edges).toEqual([
      ['u', 'f', 'wypełnia', '', ''],
      ['f', 'v', '', '', ''],
      ['v', 'api', 'tak', '', ''],
      ['v', 'err', 'nie', 'dashed', ''],
      ['api', 'crm', '', '', ''],
      ['crm', 'db', '', '', ''],
      ['a1', 'api', '', '', 'none'],
      ['a2', 'api', '', '', 'none'],
      ['x', 'y', '', '', 'both'],
    ]);
    expect(diagramDocSchema.safeParse(doc).success).toBe(true);
  });

  it('ostrzega o pominiętych konstrukcjach, a odrzuca inne typy diagramów', () => {
    const { warnings } = parseMermaid('graph TD\n  a-->b\n  style a fill:#f00\n  classDef x fill:#0f0');
    expect(warnings).toEqual(['Pominięto: style', 'Pominięto: classDef']);
    expect(() => parseMermaid('sequenceDiagram\n  A->>B: hi')).toThrow(
      'Obsługiwany jest tylko „flowchart” (otrzymano „sequenceDiagram”)',
    );
    expect(() => parseMermaid('flowchart LR\n  a[otwarte')).toThrow(MermaidError);
    expect(() => parseMermaid('   ')).toThrow('Pusty kod');
  });

  it('eksport i ponowny import zachowuje strukturę', () => {
    const { doc } = parseMermaid(`flowchart TB
      subgraph be ["Backend"]
        api[API] --> q[(Kolejka)]
      end
      u((Ktoś)) -. "loguje się" .-> api
      api --- n["Uwaga: <br> dwie linie"]
      %% shape: n note
      %% note: n N-3`);
    const again = parseMermaid(toMermaid(doc as DiagramDoc));
    expect(again.warnings).toEqual([]);
    const strip = (d: DiagramDoc) => ({
      direction: d.direction,
      nodes: [...d.nodes].sort((a, b) => a.id.localeCompare(b.id)),
      edges: d.edges.map(({ id: _id, ...e }) => e),
    });
    expect(strip(again.doc)).toEqual(strip(doc));
    expect(doc.nodes.find((n) => n.id === 'n')).toMatchObject({
      label: 'Uwaga:\ndwie linie',
      shape: 'note',
      link: { note: 'N-3' },
    });
  });
});
