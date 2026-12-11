'use client';

import {
  type DiagramChanges,
  type DiagramDoc,
  type DiagramDto,
  type DiagramRefDto,
  type DiagramWriteDto,
  diffDiagrams,
  type PrincipalRef,
  type RevisionDto,
} from '@ap/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { diagramKeys, useDiagram } from '@/lib/diagrams';
import { useMe } from '../work';

export type SaveState =
  | { kind: 'saved' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'error'; message: string }
  | { kind: 'conflict'; currentVersion: number };

const MAX_UNDO = 100;

/** Zmiana z serwera przyjęta w otwartym edytorze (np. agent przez API). */
export type RemoteChange = {
  by: PrincipalRef | null;
  fromVersion: number;
  version: number;
  changes: DiagramChanges;
};

/**
 * Stan edytora: dokument, wersja z serwera, cofnij/ponów i autozapis 1 s po ostatniej zmianie
 * (jedno żądanie naraz; zmiany w trakcie zapisu idą w następnym). Samo otwarcie niczego nie zapisuje.
 * Nowszą wersję z serwera (np. zmianę agenta) przyjmujemy, gdy nie ma niezapisanych zmian.
 */
export function useDiagramState(initial: DiagramDto, readOnly: boolean) {
  const qc = useQueryClient();
  const me = useMe();
  const key = initial.key;
  const [doc, setDoc] = useState<DiagramDoc>(initial.doc);
  const [version, setVersion] = useState(initial.version);
  const [refs, setRefs] = useState<Record<string, DiagramRefDto>>(initial.refs);
  const [save, setSave] = useState<SaveState>({ kind: 'saved' });
  const past = useRef<DiagramDoc[]>([]);
  const future = useRef<DiagramDoc[]>([]);
  const [, setHistoryTick] = useState(0);
  const bump = useCallback(() => setHistoryTick((t) => t + 1), []);
  const record = useCallback(
    (d: DiagramDoc) => {
      if (past.current.at(-1) !== d) past.current = [...past.current.slice(-MAX_UNDO + 1), d];
      future.current = [];
      bump();
    },
    [bump],
  );
  const [remote, setRemote] = useState<RemoteChange | null>(null);

  const docRef = useRef(doc);
  docRef.current = doc;
  const versionRef = useRef(version);
  versionRef.current = version;
  const dirty = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const blocked = useRef(false);
  const pendingServer = useRef<DiagramDto | null>(null);
  // Ponowny autozapis po zakończonym żądaniu; ref, bo schedule zależy od persist.
  const reschedule = useRef<() => void>(() => {});

  const persist = useCallback(
    async (opts: { force?: boolean } = {}) => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      if (inFlight.current) await inFlight.current;
      if (!dirty.current || readOnly || (blocked.current && !opts.force)) return;
      const sent = docRef.current;
      dirty.current = false;
      setSave({ kind: 'saving' });
      const run = (async () => {
        try {
          const r = await api<DiagramWriteDto>(`/diagrams/${key}/doc`, {
            method: 'PUT',
            body: { baseVersion: versionRef.current, doc: sent, layout: 'none' },
          });
          blocked.current = false;
          versionRef.current = r.version;
          setVersion(r.version);
          setRefs(r.refs);
          qc.setQueryData(diagramKeys.one(key), { ...r, doc: sent });
          qc.invalidateQueries({ queryKey: ['diagrams'] });
          setSave(dirty.current ? { kind: 'dirty' } : { kind: 'saved' });
        } catch (e) {
          dirty.current = true;
          if (e instanceof ApiError && e.status === 409) {
            blocked.current = true;
            const cur = await api<DiagramDto>(`/diagrams/${key}`).catch(() => null);
            setSave({ kind: 'conflict', currentVersion: cur?.version ?? versionRef.current + 1 });
            if (cur) {
              // Przy „Zapisz moją wersję” nadpisujemy od aktualnej wersji serwera.
              pendingServer.current = cur;
            }
          } else setSave({ kind: 'error', message: (e as Error).message });
        }
      })();
      inFlight.current = run;
      await run;
      inFlight.current = null;
      if (dirty.current && !blocked.current) reschedule.current();
    },
    [key, qc, readOnly],
  );

  const schedule = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void persist(), 1000);
  }, [persist]);
  reschedule.current = schedule;

  /** Zmiana dokumentu przez użytkownika: wpis do cofania (gdy record) i autozapis. */
  const change = useCallback(
    (fn: (d: DiagramDoc) => DiagramDoc, opts: { record?: boolean } = {}) => {
      if (readOnly) return;
      const before = docRef.current;
      const after = fn(before);
      if (after === before) return;
      if (opts.record !== false) record(before);
      docRef.current = after;
      setDoc(after);
      dirty.current = true;
      setRemote(null);
      if (!blocked.current) {
        setSave({ kind: 'dirty' });
        schedule();
      }
    },
    [readOnly, schedule, record],
  );

  /** Punkt cofania przed serią zmian bez zapisu w historii (przeciąganie, zmiana rozmiaru). */
  const checkpoint = useCallback(() => record(docRef.current), [record]);

  const undo = useCallback(() => {
    const prev = past.current.at(-1);
    if (!prev) return;
    past.current = past.current.slice(0, -1);
    future.current = [docRef.current, ...future.current];
    bump();
    change(() => prev, { record: false });
  }, [change, bump]);
  const redo = useCallback(() => {
    const next = future.current[0];
    if (!next) return;
    future.current = future.current.slice(1);
    past.current = [...past.current, docRef.current];
    bump();
    change(() => next, { record: false });
  }, [change, bump]);

  /** Dokument z serwera (układ automatyczny, Mermaid, nowsza wersja): zastępuje lokalny. */
  const adopt = useCallback(
    (d: DiagramDto, opts: { record?: boolean } = {}) => {
      if (opts.record) record(docRef.current);
      docRef.current = d.doc;
      setDoc(d.doc);
      versionRef.current = d.version;
      setVersion(d.version);
      setRefs(d.refs);
      dirty.current = false;
      blocked.current = false;
      setSave({ kind: 'saved' });
      qc.setQueryData(diagramKeys.one(key), d);
    },
    [key, qc, record],
  );

  /** Konflikt: wczytaj wersję z serwera (lokalne zmiany przepadają) albo nadpisz ją swoją. */
  const resolveConflict = useCallback(
    async (keep: 'server' | 'mine') => {
      const cur = pendingServer.current ?? (await api<DiagramDto>(`/diagrams/${key}`));
      pendingServer.current = null;
      if (keep === 'server') {
        adopt(cur);
        past.current = [];
        future.current = [];
        bump();
      } else {
        versionRef.current = cur.version;
        setVersion(cur.version);
        blocked.current = false;
        dirty.current = true;
        await persist({ force: true });
      }
    },
    [adopt, key, persist, bump],
  );

  // Nowsza wersja z serwera (SSE unieważnia zapytanie): przyjmij, gdy nic nie czeka na zapis.
  const server = useDiagram(key).data;
  useEffect(() => {
    if (!server || server.version <= versionRef.current) return;
    if (dirty.current || inFlight.current || blocked.current) return;
    const fromVersion = versionRef.current;
    const changes = diffDiagrams(docRef.current, server.doc);
    adopt(server);
    // Własne zmiany z innej karty albo przez cofnięcie w historii nie potrzebują paska.
    if (server.updatedBy?.id !== me.id)
      setRemote({ by: server.updatedBy, fromVersion, version: server.version, changes });
  }, [server, adopt, me.id]);

  /**
   * Cofnięcie zmian agenta widocznych w pasku: każde wywołanie agenta to osobna wersja w historii,
   * więc cofamy jego zdarzenia od najnowszego (jak „Cofnij” w Aktywności).
   */
  const undoRemote = useCallback(async () => {
    const r = remote;
    if (r?.by?.kind !== 'agent') return;
    const revs = await api<RevisionDto[]>(`/diagrams/${key}/revisions`);
    const count = r.version - r.fromVersion;
    const mine = revs.slice(0, count);
    if (mine.length < count || mine.some((x) => x.actor?.kind !== 'agent' || x.eventSeq === null))
      throw new Error('Po agencie zmieniał diagram ktoś jeszcze: cofnij zmiany w zakładce Historia.');
    for (const x of mine) await api(`/events/${x.eventSeq}/revert`, { method: 'POST' });
    adopt(await api<DiagramDto>(`/diagrams/${key}`), { record: true });
    setRemote(null);
    qc.invalidateQueries({ queryKey: ['revisions', 'diagram', key] });
  }, [remote, key, adopt, qc]);

  // Zapis przed zamknięciem karty i przy wyjściu z edytora.
  useEffect(() => {
    const flush = () => {
      if (!dirty.current || readOnly || blocked.current) return;
      void fetch(`/api/v1/diagrams/${key}/doc`, {
        method: 'PUT',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion: versionRef.current, doc: docRef.current, layout: 'none' }),
      });
      dirty.current = false;
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.clearTimeout(timer.current);
      flush();
    };
  }, [key, readOnly]);

  return {
    doc,
    version,
    refs,
    save,
    remote,
    dismissRemote: () => setRemote(null),
    undoRemote,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    change,
    checkpoint,
    undo,
    redo,
    adopt,
    flush: persist,
    resolveConflict,
    versionRef,
  };
}
