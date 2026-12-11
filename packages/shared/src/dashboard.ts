import type { EventDto } from './agents';
import type { ChangeRequestDto, NotificationDto } from './collab';
import type { PrincipalRef, ProjectRef, TaskDto } from './domain';

/**
 * Pulpit „Mój dzień” (GET /dashboard): wszystko, co człowiek potrzebuje zobaczyć po zalogowaniu.
 * Kolejność sekcji odpowiada pytaniom: co jest pilne, co czeka na moją decyzję, co się zmieniło.
 */

/** Dzień na pasku terminów. */
export interface DashboardDayDto {
  /** YYYY-MM-DD */
  date: string;
  /** Moje niezrobione zadania z terminem w tym dniu. */
  due: number;
}

/**
 * Wpis „Co się zmieniło”: jedno zdarzenie albo seria zmian tego samego autora w tym samym
 * projekcie w krótkim odstępie czasu (agenci potrafią zrobić dziesiątki zmian w minutę).
 */
export interface DashboardChangeDto {
  actor: PrincipalRef | null;
  project: ProjectRef | null;
  /** Czas najnowszego zdarzenia w grupie. */
  at: string;
  /** Od najnowszego; zawsze co najmniej jedno. */
  events: EventDto[];
}

export interface DashboardProjectDto {
  key: string;
  name: string;
  /** Zadania w projekcie (bez kosza). */
  total: number;
  done: number;
  inReview: number;
  /** Niezrobione po terminie. */
  overdue: number;
}

export interface DashboardAgentDto {
  agent: PrincipalRef;
  status: 'active' | 'suspended';
  lastSeenAt: string | null;
  /** Wywołania i błędy API od początku dnia. */
  callsToday: number;
  errorsToday: number;
}

export interface DashboardDto {
  /** Dzisiejsza data serwera (YYYY-MM-DD): wszystkie terminy liczone są względem niej. */
  today: string;
  /** Początek okna „Co się zmieniło”: koniec poprzedniej wizyty na pulpicie. */
  since: string;
  /**
   * Zadania do zrobienia: przypisane do mnie i niezrobione, po terminie albo z terminem w ciągu
   * 7 dni, plus zadania w przeglądzie (moje albo z projektów, które prowadzę). Rosnąco po terminie.
   */
  tasks: TaskDto[];
  /** 7 dni od dziś, dla paska terminów. */
  days: DashboardDayDto[];
  /** Propozycje agentów, które mogę rozpatrzyć (najstarsze pierwsze). */
  proposals: ChangeRequestDto[];
  /** Nieprzeczytane wzmianki i komentarze. */
  mentions: NotificationDto[];
  changes: DashboardChangeDto[];
  /** Projekty, które prowadzę albo w których jestem członkiem. */
  projects: DashboardProjectDto[];
  /** Tylko dla administratorów; dla pozostałych null. */
  agents: DashboardAgentDto[] | null;
}
