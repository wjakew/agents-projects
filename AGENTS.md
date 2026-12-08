# AGENTS.md

Instrukcje dla agentów AI pracujących w tym repozytorium.

## Commity i pull requesty

- Nie wspominaj o sobie (agencie, asystencie AI, modelu) w żadnych commitach: bez stopek `Co-Authored-By`, `Generated with …` ani podobnych dopisków w treści commita.
- To samo dotyczy opisów pull requestów, tagów i notatek do wydań.
- Wiadomość commita po polsku albo angielsku, w trybie rozkazującym, pierwsza linia do 72 znaków (np. `Dodaj zaproszenia użytkowników`).

## Projekt

Agents Project: menedżer projektów w stylu Jira z API dla agentów AI. Zaakceptowana dokumentacja jest w `docs/` (architektura, mockupy, plan faz). Trzymaj się jej stacku i kolejności faz; odstępstwa zapisuj jako ADR w `docs/architektura.html`.

- `apps/api`: NestJS 11, REST `/api/v1`, błędy jako `application/problem+json`.
- `apps/web`: Next.js 15 + Tailwind 4, minimalistyczny UI w stylu Jira (tokeny w `app/globals.css`).
- `packages/db`: schemat Drizzle i migracje SQL.
- `packages/shared`: schematy Zod i typy DTO wspólne dla API i UI.

## Polecenia

Wymagany pnpm przez corepack (`corepack enable`).

- `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm lint` muszą przechodzić przed commitem.
- `pnpm db:generate` po zmianie `packages/db/src/schema.ts`; nie edytuj ręcznie wygenerowanych migracji.
- Testy API (`apps/api/test`) używają prawdziwego Postgresa przez Testcontainers; wymagają Dockera.

## Zasady kodu

- Uprawnienia sprawdzaj w serwisach, nie tylko w kontrolerach.
- Każda zmiana danych zapisuje zdarzenie w `events` w tej samej transakcji.
- Walidacja wejścia przez schematy z `@ap/shared` (`ZodPipe`), komunikaty dla użytkownika po polsku.
- Nie commituj `.env` ani prawdziwych sekretów.
