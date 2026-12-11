'use client';

import type { ArtifactDto, ArtifactListItemDto } from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export type ArtifactFilter = { q?: string; project?: string; author?: string };

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]));
  return p.size ? `?${p}` : '';
};

export const useArtifacts = (f: ArtifactFilter) =>
  useQuery({
    queryKey: ['artifacts', f],
    queryFn: () => api<ArtifactListItemDto[]>(`/artifacts${qs(f)}`),
  });

export const useArtifact = (k: string) =>
  useQuery({ queryKey: ['artifact', k], queryFn: () => api<ArtifactDto>(`/artifacts/${k}`) });

export function useDeleteArtifact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (k: string) => api<void>(`/artifacts/${k}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['artifacts'] });
      void qc.invalidateQueries({ queryKey: ['trash'] });
    },
  });
}

/** Adres HTML wersji w piaskownicy (ten sam origin, CSP sandbox z API). */
export const artifactRawUrl = (k: string, version?: number, download = false) => {
  const p = new URLSearchParams();
  if (version) p.set('version', String(version));
  if (download) p.set('download', '1');
  return `/api/v1/artifacts/${encodeURIComponent(k)}/raw${p.size ? `?${p}` : ''}`;
};

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
