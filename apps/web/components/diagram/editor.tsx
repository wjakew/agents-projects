'use client';

import '@xyflow/react/dist/style.css';
import {
  type DiagramDto,
  type DiagramShape,
  type DiagramWriteDto,
  describeDiagramChanges,
  toMermaid,
} from '@ap/shared';
import * as DM from '@radix-ui/react-dropdown-menu';
import {
  Background,
  type Connection,
  ConnectionMode,
  Controls,
  type EdgeChangeset,
  MiniMap,
  type NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type XYPosition,
} from '@xyflow/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useDeleteDiagram, useIsDark, useUpdateDiagram } from '@/lib/diagrams';
import { useProjects } from '@/lib/queries';
import { Comments } from '../comments';
import { Icons } from '../icons';
import { Chevron, Picker } from '../picker';
import { useOpenTask } from '../task-ui';
import { Alert, Button, ConfirmDialog, cx, Kbd } from '../ui';
import { projectOptions, useCanWrite } from '../work';
import { HistoryPanel, type HistoryPreview } from './history-panel';
import { CodePanel, Inspector } from './inspector';
import {
  addConnected,
  applyGeometry,
  boxOf,
  type DiagramFlowEdge,
  duplicate,
  makeNode,
  nextId,
  relabel,
  removeIds,
  reparent,
  type ShapeFlowNode,
  toFlow,
} from './model';
import { type EditorApi, EditorCtx, edgeTypes, type FlowMarks, NO_MARKS, nodeTypes } from './nodes';
import { DRAG_TYPE, Palette } from './palette';
import { type SaveState, useDiagramState } from './use-diagram-state';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');

const mac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = matchMedia('(max-width: 767px)');
    const read = () => setNarrow(mq.matches);
    read();
    mq.addEventListener('change', read);
    return () => mq.removeEventListener('change', read);
  }, []);
  return narrow;
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function svgToPng(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error('Nie udało się wczytać obrazu'));
      img.src = url;
    });
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth * scale;
    canvas.height = img.naturalHeight * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Nie udało się zapisać PNG'))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function SaveIndicator({ save, version }: { save: SaveState; version: number }) {
  const text =
    save.kind === 'saving'
      ? 'Zapisywanie…'
      : save.kind === 'dirty'
        ? 'Niezapisane zmiany'
        : save.kind === 'error'
          ? 'Nie zapisano'
          : save.kind === 'conflict'
            ? 'Konflikt wersji'
            : `Zapisano · v${version}`;
  return (
    <span
      role="status"
      className={cx(
        'text-xs whitespace-nowrap',
        save.kind === 'error' || save.kind === 'conflict' ? 'text-red' : 'text-sub',
      )}
    >
      {text}
    </span>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-8 cursor-pointer place-items-center rounded-[3px] text-sub transition hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 max-md:size-11"
    >
      {children}
    </button>
  );
}

const UndoIcon = ({ flip }: { flip?: boolean }) => (
  <svg
    viewBox="0 0 16 16"
    width={16}
    height={16}
    aria-hidden
    style={flip ? { transform: 'scaleX(-1)' } : undefined}
  >
    <path d="M5 3L2 6l3 3M2.5 6H10a4 4 0 010 8H7" fill="none" stroke="currentColor" strokeWidth={1.5} />
  </svg>
);

function MenuItem({
  onSelect,
  children,
  hint,
  danger,
}: {
  onSelect: () => void;
  children: ReactNode;
  hint?: string;
  danger?: boolean;
}) {
  return (
    <DM.Item
      onSelect={onSelect}
      className={cx(
        'flex cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-hover max-md:min-h-11 max-md:text-sm',
        danger && 'text-red data-[highlighted]:bg-redbg',
      )}
    >
      <span className="flex-1">{children}</span>
      {hint ? <span className="text-xs text-sub">{hint}</span> : null}
    </DM.Item>
  );
}

const menuCls =
  'ap-pop z-[60] min-w-52 rounded-lg border border-line bg-bg p-1 shadow-[0_12px_32px_-8px_rgba(9,30,66,.35),0_0_0_1px_rgba(9,30,66,.04)] outline-none';

function Inner({ diagram }: { diagram: DiagramDto }) {
  const canWrite = useCanWrite();
  const narrow = useNarrow();
  const canEdit = canWrite;
  // Na telefonie panel (inspektor, kod, historia, komentarze) to arkusz od dołu, otwierany przyciskiem.
  const [sheet, setSheet] = useState(false);
  const st = useDiagramState(diagram, !canEdit);
  const { refs, change } = st;
  // Podgląd wersji z historii: płótno pokazuje tamtą wersję z obrysami zmian, bez edycji.
  const [preview, setPreview] = useState<HistoryPreview | null>(null);
  const readOnly = !canEdit || !!preview;
  const doc = preview?.view.doc ?? st.doc;
  const rf = useReactFlow<ShapeFlowNode, DiagramFlowEdge>();
  const dark = useIsDark();
  const router = useRouter();
  const openTask = useOpenTask();
  const projects = useProjects();
  const update = useUpdateDiagram(diagram.key);
  const del = useDeleteDiagram();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [tab, setTab] = useState<'insp' | 'code' | 'hist' | 'comments'>('insp');
  const [undoBusy, setUndoBusy] = useState(false);
  const [title, setTitle] = useState(diagram.title);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pointer = useRef<XYPosition | null>(null);
  const lastKey = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => setTitle(diagram.title), [diagram.title]);

  const { nodes, edges } = useMemo(
    () => toFlow(doc, refs, selected, readOnly),
    [doc, refs, selected, readOnly],
  );

  // Zaznaczenie znikniętych elementów (po cofnięciu, zmianie z serwera) wypada.
  useEffect(() => {
    const ids = new Set([...doc.nodes.map((n) => n.id), ...doc.edges.map((e) => e.id)]);
    setSelected((s) => ([...s].every((id) => ids.has(id)) ? s : new Set([...s].filter((id) => ids.has(id)))));
  }, [doc]);

  const select = useCallback((ids: string[]) => setSelected(new Set(ids)), []);

  // Dopasowanie widoku po ułożeniu strony (prop fitView liczy się, zanim panel boczny zajmie miejsce).
  // biome-ignore lint/correctness/useExhaustiveDependencies: tylko po otwarciu
  useEffect(() => {
    const t = window.setTimeout(() => rf.fitView({ padding: '48px', maxZoom: 1.2 }), 60);
    return () => window.clearTimeout(t);
  }, []);

  const onNodesChange = useCallback(
    (cs: NodeChangeset<ShapeFlowNode>) => {
      const arr = cs.toArray();
      const sel = arr.filter((c) => c.type === 'select');
      if (sel.length)
        setSelected((prev) => {
          const n = new Set(prev);
          for (const c of sel) c.selected ? n.add(c.id) : n.delete(c.id);
          return n;
        });
      if (!readOnly) change((d) => applyGeometry(d, arr) ?? d, { record: false });
    },
    [change, readOnly],
  );
  const onEdgesChange = useCallback((cs: EdgeChangeset<DiagramFlowEdge>) => {
    const sel = cs.toArray().filter((c) => c.type === 'select');
    if (sel.length)
      setSelected((prev) => {
        const n = new Set(prev);
        for (const c of sel) c.selected ? n.add(c.id) : n.delete(c.id);
        return n;
      });
  }, []);
  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      change((d) => {
        if (d.edges.some((e) => e.from === c.source && e.to === c.target)) return d;
        const id = nextId(d, 'e');
        window.setTimeout(() => select([id]));
        return { ...d, edges: [...d.edges, { id, from: c.source, to: c.target }] };
      });
    },
    [change, select],
  );

  const center = () => {
    const r = wrapper.current?.getBoundingClientRect();
    return rf.screenToFlowPosition(
      r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 },
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: center czyta aktualny widok w chwili wywołania
  const addShape = useCallback(
    (shape: DiagramShape, at?: XYPosition) => {
      let id = '';
      change((d) => {
        const n = makeNode(d, shape, at ?? center());
        id = n.id;
        return reparent({ ...d, nodes: [...d.nodes, n] }, [n.id]);
      });
      if (id) {
        select([id]);
        setEditing(id);
      }
    },
    [change, select],
  );
  const deleteSelected = useCallback(() => {
    if (!selected.size) return;
    change((d) => removeIds(d, selected));
    setSelected(new Set());
  }, [change, selected]);

  const relayout = useCallback(
    async (direction?: 'LR' | 'TB') => {
      if (readOnly) return;
      setBusy('layout');
      setError(null);
      try {
        await st.flush();
        const r = await api<DiagramWriteDto>(`/diagrams/${diagram.key}/layout`, {
          body: { baseVersion: st.versionRef.current, ...(direction ? { direction } : {}) },
        });
        st.adopt(r, { record: true });
        window.setTimeout(() => rf.fitView({ padding: '48px', maxZoom: 1.2, duration: 300 }), 50);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Nie udało się ułożyć diagramu.');
      } finally {
        setBusy(null);
      }
    },
    [readOnly, st, diagram.key, rf],
  );

  const exportAs = async (kind: 'svg' | 'png' | 'mermaid') => {
    setError(null);
    try {
      if (kind === 'mermaid') {
        download(`${diagram.key}.mmd`, new Blob([`${toMermaid(doc)}\n`], { type: 'text/plain' }));
        return;
      }
      setBusy('export');
      await st.flush();
      const res = await fetch(`/api/v1/diagrams/${diagram.key}?format=svg&theme=light`, {
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error('Nie udało się pobrać obrazu diagramu.');
      const svg = await res.text();
      if (kind === 'svg') download(`${diagram.key}.svg`, new Blob([svg], { type: 'image/svg+xml' }));
      else download(`${diagram.key}.png`, await svgToPng(svg));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // Skróty klawiszowe edytora (poza polami tekstowymi).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || editing) return;
      if (document.querySelector('[role="dialog"]')) return;
      const mod = mac() ? e.metaKey : e.ctrlKey;
      const k = e.key.toLowerCase();
      const prev = lastKey.current;
      lastKey.current = { key: k, at: Date.now() };
      // „G, potem litera” to nawigacja palety poleceń, nie skrót edytora.
      const afterG = prev.key === 'g' && Date.now() - prev.at < 1200;
      if (preview && e.key === 'Escape') {
        setPreview(null);
      } else if (mod && k === 'z' && !readOnly) {
        e.preventDefault();
        e.shiftKey ? st.redo() : st.undo();
      } else if (mod && k === 'y' && !readOnly) {
        e.preventDefault();
        st.redo();
      } else if (e.shiftKey && (e.code === 'Digit1' || e.key === '!')) {
        e.preventDefault();
        rf.fitView({ padding: '48px', maxZoom: 1.2, duration: 250 });
      } else if (readOnly) {
      } else if (mod && k === 'l') {
        e.preventDefault();
        void relayout();
      } else if (mod && k === 'd') {
        e.preventDefault();
        let ids: string[] = [];
        change((d) => {
          const r = duplicate(d, selected);
          ids = r.ids;
          return r.doc;
        });
        if (ids.length) select(ids);
      } else if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        deleteSelected();
      } else if (k === 'escape') {
        setSelected(new Set());
      } else if (k === 'enter' && selected.size === 1) {
        const id = [...selected][0]!;
        if (doc.nodes.some((n) => n.id === id)) {
          e.preventDefault();
          setEditing(id);
        }
      } else if (k === 'tab' && selected.size === 1) {
        const r = addConnected(doc, [...selected][0]!);
        if (r) {
          e.preventDefault();
          change(() => r.doc);
          select([r.id]);
          setEditing(r.id);
        }
      } else if (!mod && !e.altKey && !e.shiftKey && !afterG) {
        const shape = ({ r: 'rect', o: 'ellipse', d: 'diamond', t: 'text' } as const)[k as 'r'];
        if (shape) {
          e.preventDefault();
          addShape(shape, pointer.current ?? undefined);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, readOnly, preview, st, rf, relayout, change, selected, select, deleteSelected, doc, addShape]);

  // Obrysy: podgląd z historii albo świeża zmiana agenta (fiolet) do pierwszej własnej edycji.
  const marks = useMemo<FlowMarks>(() => {
    if (preview) return { nodes: preview.view.nodes, edges: preview.view.edges };
    const r = st.remote;
    if (r?.by?.kind !== 'agent') return NO_MARKS;
    const pick = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, 'agent' as const]));
    return {
      nodes: pick([...r.changes.nodes.added, ...r.changes.nodes.changed]),
      edges: pick([...r.changes.edges.added, ...r.changes.edges.changed]),
    };
  }, [preview, st.remote]);

  // Zmiana z serwera dodała węzły poza widokiem: dopasuj widok, żeby było je widać.
  // biome-ignore lint/correctness/useExhaustiveDependencies: tylko przy nowej zmianie z serwera
  useEffect(() => {
    const added = st.remote?.changes.nodes.added ?? [];
    const el = wrapper.current;
    if (!added.length || !el) return;
    const { x, y, zoom } = rf.getViewport();
    const outside = added.some((id) => {
      const n = st.doc.nodes.find((m) => m.id === id);
      if (!n) return false;
      const b = boxOf(n);
      const sx = b.x * zoom + x;
      const sy = b.y * zoom + y;
      return sx < 0 || sy < 0 || sx + b.w * zoom > el.clientWidth || sy + b.h * zoom > el.clientHeight;
    });
    if (outside) window.setTimeout(() => rf.fitView({ padding: '48px', maxZoom: 1.2, duration: 300 }), 50);
  }, [st.remote]);

  const reload = async (dto?: DiagramDto) => {
    st.adopt(dto ?? (await api<DiagramDto>(`/diagrams/${diagram.key}`)), { record: true });
  };

  const api_: EditorApi = useMemo(
    () => ({
      readOnly,
      editing,
      setEditing,
      commitLabel: (id, label) =>
        change((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? relabel(n, label) : n)) })),
      openLink: (k) => (k.startsWith('N-') ? router.push(`/notes?note=${k}`) : openTask(k)),
      onResizeStart: st.checkpoint,
      marks,
    }),
    [readOnly, editing, change, router, openTask, st.checkpoint, marks],
  );

  const saveTitle = () => {
    const t = title.trim();
    if (!t || t === diagram.title) return setTitle(diagram.title);
    update.mutate({ title: t }, { onError: (e) => setError(e.message) });
  };

  return (
    <EditorCtx.Provider value={api_}>
      <div className="dg -mx-4 -mt-5 -mb-10 flex h-[calc(100%+3.75rem)] min-h-[520px] flex-col md:-mx-6">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 max-md:h-[52px] max-md:gap-1 max-md:px-1">
          <Link
            href="/diagrams"
            aria-label="Wróć do diagramów"
            className="grid size-11 shrink-0 place-items-center rounded md:hidden"
          >
            <svg viewBox="0 0 16 16" width={20} height={20} aria-hidden>
              <path
                d="M10 3 5 8l5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
              />
            </svg>
          </Link>
          <Link
            href="/diagrams"
            className="hidden rounded px-1.5 py-1 text-[13px] text-sub hover:bg-hover hover:text-ink sm:inline"
          >
            Diagramy
          </Link>
          <span className="hidden text-sub sm:inline">/</span>
          <span className="text-xs font-semibold text-sub max-md:hidden">{diagram.key}</span>
          {readOnly ? (
            <h1 className="min-w-0 truncate text-[15px] font-semibold">{diagram.title}</h1>
          ) : (
            <input
              aria-label="Tytuł diagramu"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              className="min-w-0 flex-1 rounded-[3px] border-2 border-transparent bg-transparent px-1 py-0.5 text-[15px] font-semibold outline-none hover:bg-hover focus:border-blue focus:bg-bg sm:max-w-md"
            />
          )}
          {!readOnly ? (
            <Picker
              variant="inline"
              aria-label="Projekt"
              searchPlaceholder="Szukaj projektu…"
              value={diagram.project?.key ?? ''}
              onChange={(v) =>
                update.mutate({ projectKey: v || null }, { onError: (e) => setError(e.message) })
              }
              options={[{ value: '', label: 'Bez projektu' }, ...projectOptions(projects.data)]}
              className="!w-auto shrink-0 text-xs max-md:hidden"
            />
          ) : diagram.project ? (
            <span className="rounded bg-soft px-1.5 text-[11px] font-semibold text-sub">
              {diagram.project.key}
            </span>
          ) : null}
          <span className="max-sm:hidden">
            <SaveIndicator save={st.save} version={st.version} />
          </span>
          <span className="flex-1" />
          {!readOnly ? (
            <>
              <IconButton
                label={`Cofnij (${mac() ? '⌘' : 'Ctrl+'}Z)`}
                onClick={st.undo}
                disabled={!st.canUndo}
              >
                <UndoIcon />
              </IconButton>
              <span className="contents max-md:hidden">
                <IconButton
                  label={`Ponów (${mac() ? '⇧⌘' : 'Ctrl+Shift+'}Z)`}
                  onClick={st.redo}
                  disabled={!st.canRedo}
                >
                  <UndoIcon flip />
                </IconButton>
              </span>
              <Button
                variant="subtle"
                className="max-md:hidden"
                busy={busy === 'layout'}
                onClick={() => relayout()}
                title={`Układ automatyczny (${mac() ? '⌘' : 'Ctrl+'}L)`}
              >
                Układ
              </Button>
            </>
          ) : null}
          <DM.Root>
            <DM.Trigger asChild>
              <Button busy={busy === 'export'} className={readOnly ? undefined : 'max-md:hidden'}>
                Eksportuj <Chevron />
              </Button>
            </DM.Trigger>
            <DM.Portal>
              <DM.Content align="end" sideOffset={6} className={menuCls}>
                <MenuItem onSelect={() => exportAs('png')}>Obraz PNG</MenuItem>
                <MenuItem onSelect={() => exportAs('svg')}>Obraz SVG</MenuItem>
                <MenuItem onSelect={() => exportAs('mermaid')}>Kod Mermaid (.mmd)</MenuItem>
              </DM.Content>
            </DM.Portal>
          </DM.Root>
          {!readOnly ? (
            <DM.Root>
              <DM.Trigger asChild>
                <button
                  type="button"
                  aria-label="Więcej akcji"
                  className="grid size-8 cursor-pointer place-items-center rounded-[3px] text-sub hover:bg-hover hover:text-ink max-md:size-11"
                >
                  <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden>
                    <circle cx="3" cy="8" r="1.3" fill="currentColor" />
                    <circle cx="8" cy="8" r="1.3" fill="currentColor" />
                    <circle cx="13" cy="8" r="1.3" fill="currentColor" />
                  </svg>
                </button>
              </DM.Trigger>
              <DM.Portal>
                <DM.Content align="end" sideOffset={6} className={menuCls}>
                  {narrow ? (
                    <>
                      <MenuItem onSelect={st.redo}>Ponów</MenuItem>
                      <MenuItem onSelect={() => relayout()}>Układ automatyczny</MenuItem>
                      <MenuItem onSelect={() => exportAs('png')}>Eksportuj obraz PNG</MenuItem>
                      <MenuItem onSelect={() => exportAs('svg')}>Eksportuj obraz SVG</MenuItem>
                      <MenuItem onSelect={() => exportAs('mermaid')}>Eksportuj kod Mermaid</MenuItem>
                      <DM.Separator className="mx-1 my-1 h-px bg-line" />
                    </>
                  ) : null}
                  <MenuItem onSelect={() => update.mutate({ pinned: !diagram.pinned })}>
                    {diagram.pinned ? 'Odepnij z listy' : 'Przypnij na liście'}
                  </MenuItem>
                  <DM.Separator className="mx-1 my-1 h-px bg-line" />
                  <MenuItem danger onSelect={() => setConfirmDelete(true)}>
                    Przenieś do kosza
                  </MenuItem>
                </DM.Content>
              </DM.Portal>
            </DM.Root>
          ) : null}
        </header>

        {st.save.kind === 'conflict' ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-amberbg px-4 py-2 text-[13px]">
            <span className="min-w-0 flex-1">
              Diagram zmienił się na serwerze (wersja {st.save.currentVersion}), gdy go edytowałeś. Twoje
              zmiany nie są zapisane.
            </span>
            <Button onClick={() => st.resolveConflict('server')}>Wczytaj najnowszą</Button>
            <Button variant="primary" onClick={() => st.resolveConflict('mine')}>
              Zapisz moją wersję
            </Button>
          </div>
        ) : null}
        {preview ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-soft px-4 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1">
              <b className="font-semibold">Podgląd wersji</b> · {preview.label} ·{' '}
              {describeDiagramChanges(preview.view.changes)}
            </span>
            <span className="flex items-center gap-3 text-xs text-sub">
              <Legend color="var(--green)">dodane</Legend>
              <Legend color="var(--amber)">zmienione</Legend>
              <Legend color="var(--red)">usunięte</Legend>
            </span>
            <Button className="h-7 px-2 text-[12px]" onClick={() => setPreview(null)}>
              Zamknij podgląd
            </Button>
          </div>
        ) : st.remote ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 border-b border-line bg-agentbg px-4 py-1.5 text-[13px]"
          >
            <span className="min-w-0 flex-1">
              <b className="font-semibold">{st.remote.by?.name ?? 'Ktoś'}</b>
              {st.remote.by?.kind === 'agent' ? ' (agent)' : ''} zmienił diagram:{' '}
              {describeDiagramChanges(st.remote.changes)} · wersja {st.remote.version}
            </span>
            {canEdit && st.remote.by?.kind === 'agent' ? (
              <Button
                className="h-7 px-2 text-[12px]"
                busy={undoBusy}
                onClick={async () => {
                  setUndoBusy(true);
                  setError(null);
                  try {
                    await st.undoRemote();
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setUndoBusy(false);
                  }
                }}
              >
                Cofnij zmiany agenta
              </Button>
            ) : null}
            <button
              type="button"
              aria-label="Zamknij pasek zmian"
              className="grid h-7 w-7 cursor-pointer place-items-center rounded text-sub hover:bg-hover"
              onClick={st.dismissRemote}
            >
              ✕
            </button>
          </div>
        ) : null}
        {error || st.save.kind === 'error' ? (
          <div className="border-b border-line px-4 py-2">
            <Alert>{error ?? (st.save.kind === 'error' ? st.save.message : '')}</Alert>
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1">
          {!readOnly ? <Palette onAdd={(s) => addShape(s)} /> : null}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: cel upuszczania kształtów z palety; z klawiatury działa klik w paletę i R/O/D/T */}
          <div
            ref={wrapper}
            className="relative min-w-0 flex-1"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(DRAG_TYPE)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={(e) => {
              const shape = e.dataTransfer.getData(DRAG_TYPE) as DiagramShape;
              if (!shape) return;
              e.preventDefault();
              addShape(shape, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
            }}
          >
            <ReactFlow<ShapeFlowNode, DiagramFlowEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeDragStart={() => st.checkpoint()}
              onNodeDragStop={(_, __, dragged) =>
                change(
                  (d) =>
                    reparent(
                      d,
                      dragged.map((n) => n.id),
                    ),
                  { record: false },
                )
              }
              onNodeDoubleClick={(_, n) => !readOnly && setEditing(n.id)}
              onEdgeDoubleClick={(_, e) => {
                select([e.id]);
                setTab('insp');
                setSheet(true);
                window.setTimeout(() => document.getElementById('dg-elabel')?.focus(), 30);
              }}
              onPaneClick={() => {
                setEditing(null);
              }}
              onPaneMouseMove={(e) => {
                pointer.current = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
              }}
              onMoveEnd={() => undefined}
              connectionMode={ConnectionMode.Loose}
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              deleteKeyCode={null}
              selectionKeyCode="Shift"
              multiSelectionKeyCode={mac() ? 'Meta' : 'Control'}
              forceColorMode={dark ? 'dark' : 'light'}
              snapToGrid
              snapGrid={[8, 8]}
              minZoom={0.15}
              maxZoom={2.5}
              fitView
              fitViewOptions={{ padding: '48px', maxZoom: 1.2 }}
              proOptions={{ hideAttribution: true }}
              aria-label="Płótno diagramu"
            >
              <Background gap={16} size={1.2} />
              <Controls showInteractive={false} position="bottom-left" />
              {!narrow ? (
                <MiniMap position="bottom-right" pannable zoomable ariaLabel="Minimapa diagramu" />
              ) : null}
            </ReactFlow>
            {!doc.nodes.length ? (
              <div className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center">
                <div>
                  <p className="font-medium">Pusty diagram</p>
                  <p className="mt-1 text-[13px] text-sub">
                    {readOnly
                      ? 'Nie ma jeszcze elementów.'
                      : 'Kliknij kształt w palecie albo naciśnij R, O, D lub T. Kod Mermaid wklejasz w zakładce Kod.'}
                  </p>
                </div>
              </div>
            ) : null}
            {narrow && !sheet ? (
              <button
                type="button"
                onClick={() => setSheet(true)}
                className="absolute right-3 bottom-3 z-10 flex h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-bg px-4 text-sm font-medium shadow-[0_2px_8px_rgba(9,30,66,.2)]"
              >
                {selected.size ? 'Właściwości' : 'Panel'}
              </button>
            ) : null}
          </div>
          {!narrow || sheet ? (
            <aside
              aria-label="Panel diagramu"
              className={cx(
                'flex shrink-0 flex-col bg-bg',
                narrow
                  ? 'fixed inset-x-0 bottom-0 z-30 max-h-[55dvh] rounded-t-2xl border-t border-line pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(9,30,66,.2)]'
                  : 'w-[300px] border-l border-line',
              )}
            >
              <div
                role="tablist"
                aria-label="Panel"
                className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-3"
              >
                {(
                  [
                    ['insp', 'Inspektor'],
                    ['code', 'Kod'],
                    ['hist', 'Historia'],
                    ['comments', 'Komentarze'],
                  ] as const
                ).map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => {
                      setTab(k);
                      if (k !== 'hist') setPreview(null);
                    }}
                    className={cx(
                      '-mb-px cursor-pointer border-b-2 px-2 py-2.5 text-[13px] font-medium whitespace-nowrap max-md:py-3 max-md:text-sm',
                      tab === k ? 'border-blue text-blue' : 'border-transparent text-sub hover:text-ink',
                    )}
                  >
                    {l}
                  </button>
                ))}
                {narrow ? (
                  <button
                    type="button"
                    aria-label="Zamknij panel"
                    onClick={() => setSheet(false)}
                    className="ml-auto grid size-11 shrink-0 cursor-pointer place-items-center text-sub"
                  >
                    ✕
                  </button>
                ) : null}
              </div>
              <div role="tabpanel" className="min-h-0 flex-1 overflow-auto">
                {tab === 'hist' ? (
                  <HistoryPanel
                    diagramKey={diagram.key}
                    canEdit={canEdit}
                    preview={preview}
                    onPreview={(p) => {
                      setSelected(new Set());
                      setEditing(null);
                      setPreview(p);
                    }}
                    onChanged={(dto) => reload(dto)}
                    flush={() => st.flush()}
                  />
                ) : tab === 'comments' ? (
                  <div className="dg-comments p-4">
                    <Comments target={{ type: 'diagram', key: diagram.key }} />
                  </div>
                ) : tab === 'insp' ? (
                  <Inspector
                    doc={doc}
                    selected={selected}
                    readOnly={readOnly}
                    change={change}
                    onDelete={deleteSelected}
                    onRelayout={(d) => relayout(d)}
                    relayoutBusy={busy === 'layout'}
                  />
                ) : (
                  <CodePanel
                    diagramKey={diagram.key}
                    doc={doc}
                    readOnly={readOnly}
                    flush={() => st.flush()}
                    baseVersion={() => st.versionRef.current}
                    onApplied={(r) => {
                      st.adopt(r, { record: true });
                      window.setTimeout(
                        () => rf.fitView({ padding: '48px', maxZoom: 1.2, duration: 300 }),
                        50,
                      );
                    }}
                  />
                )}
              </div>
              {!readOnly && tab === 'insp' && !narrow ? (
                <p className="border-t border-line px-4 py-2 text-[11px] leading-relaxed text-sub">
                  <Kbd>R</Kbd> <Kbd>O</Kbd> <Kbd>D</Kbd> <Kbd>T</Kbd> kształty · <Kbd>Tab</Kbd> następny krok
                  · <Kbd>⇧1</Kbd> dopasuj widok
                </p>
              ) : null}
            </aside>
          ) : null}
        </div>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Przenieść ${diagram.key} do kosza?`}
        description="Diagram będzie w koszu przez 30 dni; możesz go stamtąd przywrócić."
        icon={Icons.trash}
        confirmLabel="Przenieś do kosza"
        busy={del.isPending}
        error={del.error?.message}
        onConfirm={() =>
          del.mutate(diagram.key, {
            onSuccess: () => {
              setConfirmDelete(false);
              router.push('/diagrams');
            },
          })
        }
      />
    </EditorCtx.Provider>
  );
}

function Legend({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden />
      {children}
    </span>
  );
}

/** Edytor diagramu (React Flow). Viewer: tylko podgląd; na telefonie panel jest arkuszem od dołu. */
export function DiagramEditor({ diagram }: { diagram: DiagramDto }) {
  return (
    <ReactFlowProvider>
      <Inner diagram={diagram} />
    </ReactFlowProvider>
  );
}
