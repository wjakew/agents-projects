# Agents Project

Menedżer projektów w stylu Jira, w którym ludzie i agenci AI (np. Hermes) pracują na tych samych danych.
Dokumentacja: [architektura](docs/architektura.html), [mockupy](docs/mockupy.html), [plan faz](docs/fazy.html).

**Stan:** faza 1. Działają logowanie, role, zaproszenia, reset hasła, panel użytkowników i szkielet UI.
Projekty, zadania i notatki dojdą w fazie 2, agenci i API w fazie 3.

## Struktura

```
apps/api         NestJS 11: REST /api/v1, sesje, role, zaproszenia, audyt
apps/web         Next.js 15 + Tailwind 4: UI w stylu Jira, /api/* przekierowane do API
packages/db      Drizzle ORM: schemat, migracje SQL, klient Postgres
packages/shared  Schematy Zod i typy DTO wspólne dla API i UI
docs             Zaakceptowana dokumentacja (HTML)
```

## Start lokalny

Wymagania: Node 22+, Docker. pnpm przez corepack:

```bash
corepack enable
```

```bash
pnpm install
```

```bash
cp .env.example .env
```

```bash
pnpm db:up
```

```bash
pnpm build && pnpm db:migrate
```

Pierwszy administrator (hasło z `ADMIN_PASSWORD` albo wygenerowane i wypisane raz):

```bash
pnpm admin:create --email anna@firma.pl --name "Anna Nowak"
```

Albo konto deweloperskie z `.env` (`DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD`):

```bash
pnpm admin:create:dev
```

Uruchomienie (web na http://localhost:3000, API na :4000, poczta w Mailpit na http://localhost:8025):

```bash
pnpm dev
```

## Polecenia

| Polecenie                   | Co robi                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm dev`                  | API i web w trybie watch                                                                    |
| `pnpm build`                | Build wszystkich pakietów (Turborepo)                                                       |
| `pnpm typecheck`            | TypeScript bez emisji                                                                       |
| `pnpm test`                 | Vitest: testy schematów i e2e API na prawdziwym Postgresie (Testcontainers, wymaga Dockera) |
| `pnpm lint` / `pnpm format` | Biome                                                                                       |
| `pnpm db:generate`          | Nowa migracja po zmianie `packages/db/src/schema.ts`                                        |
| `pnpm db:migrate`           | Wykonanie migracji                                                                          |

## API (faza 1)

Wszystko pod `/api/v1`, błędy w formacie `application/problem+json` (RFC 9457).

| Metoda    | Ścieżka                                                         | Dostęp                 |
| --------- | --------------------------------------------------------------- | ---------------------- |
| POST      | `/auth/login`, `/auth/logout`                                   | publiczny / zalogowany |
| GET       | `/auth/me`                                                      | zalogowany             |
| POST      | `/auth/password-reset`, `/auth/password-reset/:token`           | publiczny              |
| GET       | `/users`                                                        | zalogowany             |
| PATCH     | `/users/:id` (rola, status)                                     | admin                  |
| GET, POST | `/invitations`                                                  | admin                  |
| POST      | `/invitations/:id/resend`, `/invitations/:id/revoke`            | admin                  |
| GET, POST | `/invitations/token/:token`, `/invitations/token/:token/accept` | publiczny              |
| GET       | `/health`                                                       | publiczny              |

## Bezpieczeństwo

- Hasła: Argon2id (19 MiB, t=2), minimum 12 znaków. Logowanie liczy hash także dla nieistniejącego konta, żeby czas odpowiedzi nie zdradzał, czy konto istnieje.
- Sesje: losowy token 256 bitów w ciasteczku `HttpOnly; SameSite=Lax` (`Secure` na produkcji). W bazie przechowywany jest tylko skrót SHA-256. Sesja przedłuża się przy aktywności, wygasa po 14 dniach bezczynności.
- Zaproszenia i reset hasła: jednorazowe tokeny (72 h / 1 h). Nowe zaproszenie unieważnia poprzednie. Reset hasła kończy wszystkie sesje.
- CSRF: SameSite=Lax oraz odrzucanie żądań zmieniających dane z obcym nagłówkiem `Origin`.
- Limity: 10 prób na minutę na IP dla logowania, resetu i zaproszeń (`AUTH_RATE_LIMIT`).
- Ochrona ostatniego aktywnego administratora. Zablokowanie konta kończy jego sesje.
- Każda zmiana trafia do tabeli `events` (audyt, a od fazy 4 źródło zdarzeń dla agentów).

## Wdrożenie

`docker-compose.prod.yml` uruchamia Postgres, jednorazowe migracje, API, web i Caddy (automatyczny TLS).
Skopiuj `.env.prod.example` do `.env.prod`, uzupełnij wartości, a potem:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Pierwszy administrator na serwerze:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api node dist/cli/create-admin.js --email anna@firma.pl --name "Anna Nowak"
```
