import { z } from 'zod';
import { type PrincipalRef, type ProjectRef, projectKeySchema } from './domain';

/*
 * Artefakty (ADR-019): samodzielne strony HTML, które agenci zostawiają jako raporty, podsumowania
 * i wizualizacje. Widzą je wszyscy użytkownicy. HTML jest wyświetlany w piaskownicy (CSP sandbox,
 * bez sieci), więc może zawierać własne style i skrypty, ale nie może niczego pobrać ani wysłać.
 */

export const ARTIFACT_LIMITS = {
  /** Rozmiar HTML jednej wersji w bajtach (UTF-8). */
  bytes: 2 * 1024 * 1024,
  title: 120,
  description: 2000,
} as const;

export const ARTIFACT_KEY = /^A-\d{1,9}$/;

const taskKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,9}$/, 'Nieprawidłowy klucz zadania, np. WEB-12 albo T-3');

const titleSchema = z
  .string({ error: 'Podaj tytuł artefaktu' })
  .trim()
  .min(1, 'Podaj tytuł artefaktu')
  .max(ARTIFACT_LIMITS.title, `Tytuł może mieć najwyżej ${ARTIFACT_LIMITS.title} znaków`);
const descriptionSchema = z
  .string()
  .trim()
  .max(ARTIFACT_LIMITS.description, `Opis może mieć najwyżej ${ARTIFACT_LIMITS.description} znaków`);

export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

const htmlSchema = z
  .string({ error: 'Podaj treść HTML artefaktu' })
  .min(1, 'Podaj treść HTML artefaktu')
  .refine(
    (v) => utf8Bytes(v) <= ARTIFACT_LIMITS.bytes,
    `Artefakt może mieć najwyżej ${ARTIFACT_LIMITS.bytes / 1024 / 1024} MB HTML`,
  );

export const createArtifactSchema = z.object({
  title: titleSchema,
  description: descriptionSchema.default(''),
  html: htmlSchema,
  /** Projekt, którego dotyczy artefakt (opcjonalnie). */
  projectKey: projectKeySchema.optional(),
  /** Zadanie, którego dotyczy artefakt (opcjonalnie); projekt bierzemy z zadania. */
  taskKey: taskKeySchema.optional(),
});
export type CreateArtifactInput = z.infer<typeof createArtifactSchema>;

export const updateArtifactSchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    /** Nowa treść = nowa wersja. */
    html: htmlSchema.optional(),
    /** Blokada optymistyczna: wersja, którą edytujesz (409, gdy ktoś zdążył zapisać nowszą). */
    baseVersion: z.number().int().min(1).optional(),
    /** Zmiana powiązania z zadaniem; null odłącza. */
    taskKey: taskKeySchema.nullable().optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined || v.description !== undefined || v.html !== undefined || v.taskKey !== undefined,
    'Brak zmian do zapisania',
  );
export type UpdateArtifactInput = z.infer<typeof updateArtifactSchema>;

export const artifactListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  /** Klucz projektu albo "none" (bez projektu). */
  project: z.string().trim().max(10).optional(),
  task: taskKeySchema.optional(),
  /** id autora (człowiek albo agent). */
  author: z.uuid('Nieprawidłowy autor').optional(),
  limit: z.coerce.number().int().min(1).max(200, 'Limit to najwyżej 200').default(100),
});
export type ArtifactListQuery = z.infer<typeof artifactListQuerySchema>;

export const artifactRawQuerySchema = z.object({
  version: z.coerce.number().int().min(1, 'Nieprawidłowa wersja').optional(),
  /** attachment: pobranie pliku .html zamiast wyświetlenia. */
  download: z
    .enum(['0', '1'])
    .optional()
    .transform((v) => v === '1'),
});
export type ArtifactRawQuery = z.infer<typeof artifactRawQuerySchema>;

export const artifactGetQuerySchema = z.object({
  /** Dołącz HTML bieżącej (albo wskazanej) wersji w polu html. */
  includeHtml: z
    .enum(['0', '1', 'true', 'false'])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
  version: z.coerce.number().int().min(1).optional(),
});
export type ArtifactGetQuery = z.infer<typeof artifactGetQuerySchema>;

export interface ArtifactVersionDto {
  version: number;
  size: number;
  createdBy: PrincipalRef | null;
  createdAt: string;
}

export interface ArtifactListItemDto {
  id: string;
  key: string;
  title: string;
  description: string;
  project: ProjectRef | null;
  task: { key: string; title: string } | null;
  version: number;
  size: number;
  createdBy: PrincipalRef | null;
  updatedBy: PrincipalRef | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactDto extends ArtifactListItemDto {
  versions: ArtifactVersionDto[];
  /** Ścieżka do wyświetlenia HTML (w piaskownicy). */
  rawUrl: string;
  /** Czy pytający może zmienić / usunąć artefakt. */
  canEdit: boolean;
  canDelete: boolean;
  /** HTML wersji, gdy zapytano o includeHtml. */
  html?: string;
}
