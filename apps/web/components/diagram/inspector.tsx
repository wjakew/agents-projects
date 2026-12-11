'use client';

import {
  DIAGRAM_COLORS,
  DIAGRAM_SHAPES,
  type DiagramColor,
  type DiagramDoc,
  type DiagramEdge,
  type DiagramNode,
  type DiagramShape,
  type DiagramWriteDto,
  toMermaid,
} from '@ap/shared';
import { useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { Picker } from '../picker';
import { Alert, Button, CopyButton, cx, Input, plural } from '../ui';
import { COLOR_LABELS, colorOf, linkKey, relabel, reshape, SHAPE_LABELS } from './model';
import { ShapeIcon } from './palette';

const field = 'mb-1 block text-xs font-semibold text-sub';
const section = 'border-b border-line px-4 py-3.5';

type Change = (fn: (d: DiagramDoc) => DiagramDoc) => void;

const LINK_RE = /^([A-Z][A-Z0-9]{1,9}-\d+|T-\d+|N-\d+)$/;

function NodePanel({
  n,
  doc,
  change,
  onDelete,
}: {
  n: DiagramNode;
  doc: DiagramDoc;
  change: Change;
  onDelete: () => void;
}) {
  const [label, setLabel] = useState(n.label);
  const [link, setLink] = useState(linkKey(n) ?? '');
  useEffect(() => setLabel(n.label), [n.label]);
  useEffect(() => setLink(linkKey(n) ?? ''), [n]);
  const set = (patch: Partial<DiagramNode> | ((x: DiagramNode) => DiagramNode)) =>
    change((d) => ({
      ...d,
      nodes: d.nodes.map((x) =>
        x.id === n.id ? (typeof patch === 'function' ? patch(x) : { ...x, ...patch }) : x,
      ),
    }));
  const linkValue = link.trim().toUpperCase();
  const linkBad = !!linkValue && !LINK_RE.test(linkValue);
  const saveLink = () => {
    if (linkBad || linkValue === (linkKey(n) ?? '')) return;
    set((x) => {
      const { link: _, ...rest } = x;
      if (!linkValue) return rest;
      return { ...rest, link: linkValue.startsWith('N-') ? { note: linkValue } : { task: linkValue } };
    });
  };
  const groups = doc.nodes.filter((x) => x.shape === 'group' && x.id !== n.id);
  const isGroup = n.shape === 'group';
  return (
    <>
      <div className={section}>
        <div className="mb-2 flex items-center gap-2">
          <span className="text-xs font-semibold text-sub">{isGroup ? 'Ramka' : 'Węzeł'}</span>
          <code className="rounded bg-soft px-1 text-[11px] text-sub">{n.id}</code>
        </div>
        <label className={field} htmlFor="dg-label">
          Etykieta
        </label>
        <textarea
          id="dg-label"
          value={label}
          rows={2}
          maxLength={200}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => label.trim() && label !== n.label && set((x) => relabel(x, label.trim()))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
          className="w-full resize-y rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-blue"
        />
      </div>
      {!isGroup ? (
        <div className={section}>
          <span className={field}>Kształt</span>
          <fieldset className="grid grid-cols-4 gap-1" aria-label="Kształt">
            {DIAGRAM_SHAPES.filter((s) => s !== 'group').map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={n.shape === s}
                title={SHAPE_LABELS[s]}
                aria-label={SHAPE_LABELS[s]}
                onClick={() => set((x) => reshape(x, s as DiagramShape))}
                className={cx(
                  'grid h-8 cursor-pointer place-items-center rounded border text-sub transition',
                  n.shape === s ? 'border-blue bg-bluebg text-blue' : 'border-line hover:bg-hover',
                )}
              >
                <ShapeIcon shape={s} />
              </button>
            ))}
          </fieldset>
          {n.shape !== 'task' && n.shape !== 'text' ? (
            <>
              <span className={cx(field, 'mt-3')}>Kolor</span>
              <fieldset className="flex flex-wrap gap-1.5" aria-label="Kolor">
                {DIAGRAM_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={colorOf(n) === c}
                    title={COLOR_LABELS[c]}
                    aria-label={COLOR_LABELS[c]}
                    onClick={() => set({ color: c as DiagramColor })}
                    className={cx(
                      'size-6 cursor-pointer rounded-full border-2 transition',
                      colorOf(n) === c ? 'ring-2 ring-blue ring-offset-2 ring-offset-bg' : 'hover:scale-110',
                    )}
                    style={{ background: `var(--dg-${c}-bg)`, borderColor: `var(--dg-${c})` }}
                  />
                ))}
              </fieldset>
            </>
          ) : null}
        </div>
      ) : null}
      {!isGroup ? (
        <div className={section}>
          <label className={field} htmlFor="dg-link">
            Powiązanie
          </label>
          <Input
            id="dg-link"
            value={link}
            placeholder="WEB-12 albo N-3"
            aria-invalid={linkBad || undefined}
            onChange={(e) => setLink(e.target.value)}
            onBlur={saveLink}
            onKeyDown={(e) => e.key === 'Enter' && saveLink()}
            className="w-full"
          />
          <p className={cx('mt-1 text-xs', linkBad ? 'text-red' : 'text-sub')}>
            {linkBad
              ? 'Podaj klucz zadania (WEB-12, T-3) albo notatki (N-3).'
              : 'Węzeł pokaże aktualny tytuł i status.'}
          </p>
          {groups.length ? (
            <>
              <span className={cx(field, 'mt-3')}>Ramka</span>
              <Picker
                aria-label="Ramka"
                value={n.parent ?? ''}
                onChange={(v) =>
                  set((x) => {
                    const { parent: _, ...rest } = x;
                    return v ? { ...rest, parent: v } : rest;
                  })
                }
                options={[
                  { value: '', label: 'Bez ramki' },
                  ...groups.map((g) => ({ value: g.id, label: g.label })),
                ]}
              />
            </>
          ) : null}
        </div>
      ) : null}
      <div className="px-4 py-3.5">
        <Button variant="subtle" className="text-red" onClick={onDelete}>
          Usuń {isGroup ? 'ramkę' : 'węzeł'}
        </Button>
        {isGroup ? <p className="mt-1 text-xs text-sub">Węzły w ramce zostaną na diagramie.</p> : null}
      </div>
    </>
  );
}

function EdgePanel({
  e,
  doc,
  change,
  onDelete,
}: {
  e: DiagramEdge;
  doc: DiagramDoc;
  change: Change;
  onDelete: () => void;
}) {
  const [label, setLabel] = useState(e.label ?? '');
  useEffect(() => setLabel(e.label ?? ''), [e.label]);
  const set = (fn: (x: DiagramEdge) => DiagramEdge) =>
    change((d) => ({ ...d, edges: d.edges.map((x) => (x.id === e.id ? fn(x) : x)) }));
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
  const opt = (k: 'style' | 'arrow', v: string, def: string) =>
    set((x) => {
      const next = { ...x } as Record<string, unknown>;
      if (v === def) delete next[k];
      else next[k] = v;
      return next as DiagramEdge;
    });
  return (
    <>
      <div className={section}>
        <div className="mb-2 flex items-center gap-2">
          <span className="text-xs font-semibold text-sub">Połączenie</span>
          <code className="rounded bg-soft px-1 text-[11px] text-sub">{e.id}</code>
        </div>
        <p className="mb-3 text-[13px]">
          {name(e.from)} <span className="text-sub">→</span> {name(e.to)}
        </p>
        <label className={field} htmlFor="dg-elabel">
          Etykieta
        </label>
        <Input
          id="dg-elabel"
          value={label}
          maxLength={200}
          placeholder="np. tak, HTTPS, zapis"
          onChange={(ev) => setLabel(ev.target.value)}
          onBlur={() =>
            label.trim() !== (e.label ?? '') &&
            set((x) => {
              const { label: _, ...rest } = x;
              return label.trim() ? { ...rest, label: label.trim() } : rest;
            })
          }
          onKeyDown={(ev) => ev.key === 'Enter' && (ev.target as HTMLInputElement).blur()}
          className="w-full"
        />
      </div>
      <div className={section}>
        <span className={field}>Linia</span>
        <Picker
          aria-label="Linia"
          value={e.style ?? 'solid'}
          onChange={(v) => opt('style', v, 'solid')}
          options={[
            { value: 'solid', label: 'Ciągła' },
            { value: 'dashed', label: 'Przerywana' },
          ]}
        />
        <span className={cx(field, 'mt-3')}>Strzałki</span>
        <Picker
          aria-label="Strzałki"
          value={e.arrow ?? 'end'}
          onChange={(v) => opt('arrow', v, 'end')}
          options={[
            { value: 'end', label: 'Na końcu' },
            { value: 'both', label: 'Na obu końcach' },
            { value: 'none', label: 'Bez strzałek' },
          ]}
        />
        <Button className="mt-3" onClick={() => set((x) => ({ ...x, from: x.to, to: x.from }))}>
          Odwróć kierunek
        </Button>
      </div>
      <div className="px-4 py-3.5">
        <Button variant="subtle" className="text-red" onClick={onDelete}>
          Usuń połączenie
        </Button>
      </div>
    </>
  );
}

export function Inspector({
  doc,
  selected,
  readOnly,
  change,
  onDelete,
  onRelayout,
  relayoutBusy,
}: {
  doc: DiagramDoc;
  selected: ReadonlySet<string>;
  readOnly: boolean;
  change: Change;
  onDelete: () => void;
  onRelayout: (direction?: 'LR' | 'TB') => void;
  relayoutBusy: boolean;
}) {
  const ids = [...selected];
  const nodes = doc.nodes.filter((n) => selected.has(n.id));
  const edges = doc.edges.filter((e) => selected.has(e.id));
  if (!readOnly && ids.length === 1 && nodes[0])
    return <NodePanel key={nodes[0].id} n={nodes[0]} doc={doc} change={change} onDelete={onDelete} />;
  if (!readOnly && ids.length === 1 && edges[0])
    return <EdgePanel key={edges[0].id} e={edges[0]} doc={doc} change={change} onDelete={onDelete} />;
  if (!readOnly && ids.length > 1)
    return (
      <div className={section}>
        <p className="mb-3 text-[13px]">
          Zaznaczono {plural(nodes.length, ['węzeł', 'węzły', 'węzłów'])}
          {edges.length ? ` i ${plural(edges.length, ['połączenie', 'połączenia', 'połączeń'])}` : ''}.
        </p>
        {nodes.length ? (
          <>
            <span className={field}>Kolor</span>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {DIAGRAM_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={COLOR_LABELS[c]}
                  aria-label={`Kolor: ${COLOR_LABELS[c]}`}
                  onClick={() =>
                    change((d) => ({
                      ...d,
                      nodes: d.nodes.map((n) =>
                        selected.has(n.id) && n.shape !== 'group' ? { ...n, color: c } : n,
                      ),
                    }))
                  }
                  className="size-6 cursor-pointer rounded-full border-2 transition hover:scale-110"
                  style={{ background: `var(--dg-${c}-bg)`, borderColor: `var(--dg-${c})` }}
                />
              ))}
            </div>
          </>
        ) : null}
        <Button variant="subtle" className="text-red" onClick={onDelete}>
          Usuń zaznaczone
        </Button>
      </div>
    );
  return (
    <>
      <div className={section}>
        <span className={field}>Kierunek</span>
        <Picker
          aria-label="Kierunek układu"
          value={doc.direction}
          disabled={readOnly || relayoutBusy}
          onChange={(v) => onRelayout(v as 'LR' | 'TB')}
          options={[
            { value: 'LR', label: 'Od lewej do prawej' },
            { value: 'TB', label: 'Z góry na dół' },
          ]}
        />
        <p className="mt-1 text-xs text-sub">Zmiana kierunku układa diagram od nowa.</p>
      </div>
      <div className={section}>
        <span className={field}>Elementy</span>
        <p className="text-[13px]">
          {plural(doc.nodes.length, ['węzeł', 'węzły', 'węzłów'])} ·{' '}
          {plural(doc.edges.length, ['połączenie', 'połączenia', 'połączeń'])}
        </p>
      </div>
      {!readOnly ? (
        <div className="space-y-2 px-4 py-4 text-center text-[13px] text-sub">
          <p>Zaznacz węzeł lub połączenie, żeby je edytować.</p>
          <p>Przeciągnij z kółka na krawędzi węzła, żeby połączyć. Dwuklik zmienia etykietę.</p>
        </div>
      ) : null}
    </>
  );
}

/** Zakładka Kod: diagram jako Mermaid; zmieniony kod zastępuje diagram (pozycje istniejących id zostają). */
export function CodePanel({
  diagramKey,
  doc,
  readOnly,
  flush,
  baseVersion,
  onApplied,
}: {
  diagramKey: string;
  doc: DiagramDoc;
  readOnly: boolean;
  flush: () => Promise<void>;
  baseVersion: () => number;
  onApplied: (r: DiagramWriteDto) => void;
}) {
  const generated = toMermaid(doc);
  const [code, setCode] = useState(generated);
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  useEffect(() => {
    if (!edited) setCode(generated);
  }, [generated, edited]);
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await flush();
      const r = await api<DiagramWriteDto>(`/diagrams/${diagramKey}/doc`, {
        method: 'PUT',
        body: { baseVersion: baseVersion(), mermaid: code, layout: 'new' },
      });
      setWarnings(r.warnings);
      setEdited(false);
      onApplied(r);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Nie udało się zastosować kodu.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-full flex-col p-4">
      <p className="mb-2 text-xs text-sub">
        Diagram jako Mermaid: wklej do README albo zmień i zastosuj. Ten sam format wysyłają agenci.
      </p>
      <textarea
        aria-label="Kod Mermaid"
        spellCheck={false}
        readOnly={readOnly}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setEdited(true);
        }}
        className="min-h-[240px] w-full flex-1 resize-none rounded-[3px] border-2 border-line bg-side p-2 font-mono text-[12px] leading-relaxed outline-none focus:border-blue"
      />
      {error ? (
        <div className="mt-2">
          <Alert>{error}</Alert>
        </div>
      ) : null}
      {warnings.length ? <p className="mt-2 text-xs text-amber">{warnings.join(' · ')}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <CopyButton text={code} label="Kopiuj" />
        {!readOnly && edited ? (
          <>
            <Button variant="primary" busy={busy} onClick={apply}>
              Zastosuj
            </Button>
            <Button
              variant="subtle"
              onClick={() => {
                setEdited(false);
                setError(null);
              }}
            >
              Odrzuć zmiany
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}
