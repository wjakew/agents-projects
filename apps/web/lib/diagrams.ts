'use client';

import type {
  CreateDiagramInput,
  DiagramDto,
  DiagramListItemDto,
  DiagramPreviewDto,
  DiagramWriteDto,
  UpdateDiagramInput,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './api';
import { invalidateWork } from './queries';

export const diagramKeys = {
  list: (f: { project?: string; q?: string }) => ['diagrams', f] as const,
  one: (k: string) => ['diagram', k] as const,
};

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]));
  return p.size ? `?${p}` : '';
};

export const useDiagrams = (f: { project?: string; q?: string }) =>
  useQuery({
    queryKey: diagramKeys.list(f),
    queryFn: () => api<DiagramListItemDto[]>(`/diagrams${qs(f)}`),
  });

export const useDiagram = (k: string) =>
  useQuery({ queryKey: diagramKeys.one(k), queryFn: () => api<DiagramDto>(`/diagrams/${k}`) });

export function useCreateDiagram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: Partial<CreateDiagramInput> & { title: string }) =>
      api<DiagramWriteDto>('/diagrams', { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['diagrams'] }),
  });
}

export function useUpdateDiagram(k: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: UpdateDiagramInput) => api<DiagramDto>(`/diagrams/${k}`, { method: 'PATCH', body: b }),
    onSuccess: (d) => {
      qc.setQueryData(diagramKeys.one(k), d);
      qc.invalidateQueries({ queryKey: ['diagrams'] });
    },
  });
}

export function useDeleteDiagram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (k: string) => api(`/diagrams/${k}`, { method: 'DELETE' }),
    onSuccess: () => invalidateWork(qc),
  });
}

/** Podgląd Mermaid bez zapisu (POST /diagrams/preview), z opóźnieniem po ostatnim znaku. */
export function useDiagramPreview(mermaid: string | null, dark: boolean) {
  const [debounced, setDebounced] = useState(mermaid);
  useEffect(() => {
    const h = setTimeout(() => setDebounced(mermaid), 350);
    return () => clearTimeout(h);
  }, [mermaid]);
  return useQuery({
    queryKey: ['diagram-preview', debounced, dark],
    enabled: !!debounced?.trim(),
    queryFn: () =>
      api<DiagramPreviewDto>('/diagrams/preview', {
        body: { mermaid: debounced, theme: dark ? 'dark' : 'light' },
      }),
    retry: false,
    placeholderData: (prev) => prev,
  });
}

/** Czy widać teraz ciemny motyw (ustawienie ręczne albo systemowe). */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const read = () => {
      const t = document.documentElement.dataset.theme;
      setDark(t === 'dark' || (!t && mq.matches));
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    mq.addEventListener('change', read);
    return () => {
      obs.disconnect();
      mq.removeEventListener('change', read);
    };
  }, []);
  return dark;
}

/** Adres SVG do miniatury; wersja w adresie unieważnia pamięć podręczną przeglądarki po zmianie. */
export const diagramSvgUrl = (key: string, version: number, dark: boolean) =>
  `/api/v1/diagrams/${key}?format=svg&theme=${dark ? 'dark' : 'light'}&v=${version}`;

export type DiagramTemplate = { id: string; label: string; description: string; mermaid: string };

export const DIAGRAM_TEMPLATES: DiagramTemplate[] = [
  {
    id: 'flow',
    label: 'Schemat blokowy',
    description: 'Start, decyzja, dwie ścieżki',
    mermaid: `flowchart LR
  start((Start)) --> krok[Krok procesu]
  krok --> dec{Warunek?}
  dec -->|tak| ok(Ścieżka A)
  dec -->|nie| alt(Ścieżka B)
  ok --> end1((Koniec))
  alt --> end1`,
  },
  {
    id: 'arch',
    label: 'Architektura',
    description: 'Klient, API, baza i kolejka',
    mermaid: `flowchart LR
  user((Użytkownik)) -->|HTTPS| web(Aplikacja web)
  web --> api[API]
  subgraph dane [Dane]
    api --> db[(Baza danych)]
    api --> cache[(Cache)]
  end
  api -.->|zdarzenia| worker[Worker]
  %% color: worker purple`,
  },
  {
    id: 'mind',
    label: 'Mapa myśli',
    description: 'Temat i cztery gałęzie',
    mermaid: `flowchart LR
  temat((Temat)) --- a(Pomysł 1)
  temat --- b(Pomysł 2)
  temat --- c(Pomysł 3)
  temat --- d(Pomysł 4)
  %% color: temat purple
  %% color: a blue
  %% color: b green
  %% color: c orange
  %% color: d teal`,
  },
];
