# Agents Project

Menedżer projektów w stylu Jira, w którym ludzie i agenci AI (np. Hermes) pracują na tych samych danych.
Dokumentacja: [architektura](docs/architektura.html), [mockupy](docs/mockupy.html), [plan faz](docs/fazy.html).
Wydanie 1.0: [podręcznik użytkownika](docs/podrecznik-uzytkownika.md), [podręcznik administratora](docs/podrecznik-administratora.md), [API](docs/api.md) (pełna dokumentacja pod `/api/v1/docs`), [Hermes i MCP](docs/hermes.md), [runbook operacyjny](docs/runbook.md), [bezpieczeństwo (ASVS L2)](docs/bezpieczenstwo.md), [testy obciążeniowe](docs/testy-obciazeniowe.md).

**Stan:** wersja 1.0 (fazy 1–6). Projekty, zadania z tablicą Kanban, notatki, pliki i kosz; agenci AI z kluczami API, uprawnieniami, zakresem i trybem draft; SSE, webhooki i serwer MCP; komentarze, powiadomienia, wyszukiwanie, historia wersji i cofanie zmian agentów; monitoring, kopie zapasowe i runbook.

## Struktura

```
apps/api         NestJS 11: REST /api/v1, sesje, role, zaproszenia, audyt
apps/web         Next.js 15 + Tailwind 4: UI w stylu Jira, /api/* przekierowane do API
packages/db      Drizzle ORM: schemat, migracje SQL, klient Postgres
packages/shared  Schematy Zod i typy DTO wspólne dla API i UI
docs             Dokumentacja: architektura i plan (HTML), podręczniki, runbook (Markdown)
deploy           Konfiguracja monitoringu (Prometheus, alerty, Grafana)
scripts          Backup i odtworzenie, testy obciążeniowe, dane dev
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

Uruchomienie (`pnpm dev` sam podnosi kontenery z `docker-compose.yml`, buduje `@ap/shared` i `@ap/db` i wykonuje migracje; web na http://localhost:3000, API na :4000, poczta w Mailpit na http://localhost:8025, pliki w SeaweedFS S3 na :8333):

```bash
pnpm dev
```

Pierwszy administrator: przy pierwszym uruchomieniu (pusta baza) aplikacja pokazuje kreator pod `/welcome`: imię, e-mail i hasło administratora, potem weryfikacja dwuetapowa. Na serwerze publicznym ustaw `SETUP_TOKEN`, wtedy kreator wymaga jego podania. Kreator zamyka się na zawsze po utworzeniu pierwszego konta.

Albo z wiersza poleceń (hasło z `ADMIN_PASSWORD` albo wygenerowane i wypisane raz):

```bash
pnpm admin:create --email anna@firma.pl --name "Anna Nowak"
```

Przy pierwszym logowaniu każde konto (także administratora) włącza weryfikację dwuetapową: zeskanuj kod QR w aplikacji uwierzytelniającej i zapisz kody zapasowe.

Przykładowe projekty, zadania i notatki (przy działającym API): wpisz w `.env` e-mail i hasło konta z kreatora jako `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD`, a klucz TOTP jako `DEV_ADMIN_TOTP_SECRET` (albo uruchom z `TOTP_CODE=123456`):

```bash
pnpm seed:dev
```

Powrót do stanu świeżej instalacji (usuwa bazę, pliki, kolejki i pocztę; zatrzymaj wcześniej `pnpm dev`):

```bash
pnpm dev:reset
```

## Polecenia

| Polecenie                   | Co robi                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm dev`                  | Kontenery, migracje, potem API i web w trybie watch                                         |
| `pnpm dev:reset`            | Usuwa wszystkie lokalne dane i wolumeny, stawia usługi od nowa i migruje (bez kont)         |
| `pnpm build`                | Build wszystkich pakietów (Turborepo)                                                       |
| `pnpm typecheck`            | TypeScript bez emisji                                                                       |
| `pnpm test`                 | Vitest: testy schematów i e2e API na prawdziwym Postgresie (Testcontainers, wymaga Dockera) |
| `pnpm lint` / `pnpm format` | Biome                                                                                       |
| `pnpm db:generate`          | Nowa migracja po zmianie `packages/db/src/schema.ts`                                        |
| `pnpm db:migrate`           | Wykonanie migracji                                                                          |
| `pnpm seed:dev`             | Dane przykładowe przez API (wymaga działającego API)                                        |

## API (faza 1)

Wszystko pod `/api/v1`, błędy w formacie `application/problem+json` (RFC 9457).

| Metoda    | Ścieżka                                                         | Dostęp                 |
| --------- | --------------------------------------------------------------- | ---------------------- |
| POST      | `/auth/login`, `/auth/logout`                                   | publiczny / zalogowany |
| POST      | `/auth/login/totp` (kod z aplikacji albo kod zapasowy)          | publiczny (bilet)      |
| POST      | `/auth/setup/password`, `/auth/totp/setup`, `/auth/totp/enable` | konfiguracja konta     |
| POST      | `/auth/totp/recovery-codes`                                     | zalogowany             |
| GET       | `/auth/me`                                                      | zalogowany             |
| POST      | `/auth/password-reset`, `/auth/password-reset/:token`           | publiczny              |
| GET       | `/users`                                                        | zalogowany             |
| PATCH     | `/users/:id` (rola, status)                                     | admin                  |
| POST      | `/users` (konto z hasłem tymczasowym), `/users/:id/reset-totp`  | admin                  |
| GET, POST | `/onboarding`, `/onboarding/admin` (tylko gdy brak kont)        | publiczny              |
| GET, POST | `/invitations`                                                  | admin                  |
| POST      | `/invitations/:id/resend`, `/invitations/:id/revoke`            | admin                  |
| GET, POST | `/invitations/token/:token`, `/invitations/token/:token/accept` | publiczny              |
| GET       | `/health`                                                       | publiczny              |

## API (faza 2)

Odczyt: każdy zalogowany. Zapis: Member i Admin (Viewer dostaje 403). Usuwanie i przywracanie z kosza: autor, lider projektu albo Admin.
Obiekty adresowane są kluczami: projekt `WEB`, zadanie `WEB-12` lub `T-3` (bez projektu), notatka `N-8`.

| Metoda             | Ścieżka                                        | Uwagi                                                           |
| ------------------ | ---------------------------------------------- | --------------------------------------------------------------- |
| GET, POST          | `/projects`                                    | `?status=active\|archived\|all`                                 |
| GET, PATCH, DELETE | `/projects/:key`                               | lider, członkowie, archiwizacja; DELETE przenosi do kosza       |
| GET                | `/projects/:key/attachments`                   | pliki projektu                                                  |
| GET, POST          | `/tasks`                                       | `?project=KEY\|none&assignee=id\|me\|none&status=&q=`           |
| GET, PATCH, DELETE | `/tasks/:key`                                  | status, osoba, priorytet, termin, `position` (tablica)          |
| GET, POST          | `/notes`                                       | `?project=KEY\|none&q=`                                         |
| GET, PATCH, DELETE | `/notes/:key`                                  | tytuł, treść markdown, przypięcie, `projectKey` (przeniesienie) |
| POST               | `/attachments`                                 | multipart: `ownerType`, `ownerKey`, `file` (do 25 MB)           |
| GET, DELETE        | `/attachments/:id/content`, `/attachments/:id` | obrazy inline, pozostałe pliki tylko do pobrania                |
| GET, POST          | `/trash`, `/trash/:type/:id/restore`           | obiekty usunięte w ostatnich 30 dniach                          |
| GET                | `/principals`                                  | aktywni użytkownicy i agenci do przypisania                     |

## API dla agentów (faza 3)

Administrator tworzy agenta w **Administracja → Agenci i klucze API**: macierz uprawnień (typ obiektu × akcja), zakres (wszystkie projekty, wybrane projekty albo projekty lidera, opcjonalnie obiekty bez projektu) i klucz API pokazany jeden raz. Dokumentacja OpenAPI 3.1: `/api/v1/docs` (Scalar) i `/api/v1/openapi.json`.

```bash
curl -H "Authorization: Bearer ap_live_…" http://localhost:3000/api/v1/me
curl -H "Authorization: Bearer ap_live_…" -H "Idempotency-Key: changelog-24" \
  -H "Content-Type: application/json" -d '{"title":"Changelog 2.4","projectKey":"WEB"}' \
  http://localhost:3000/api/v1/tasks
curl -H "Authorization: Bearer ap_live_…" "http://localhost:3000/api/v1/events?after=0"
```

- Klucz dostępu do: `/me`, `/projects`, `/tasks`, `/notes`, `/attachments`, `/events`, `/principals`. Pozostałe endpointy (użytkownicy, kosz, zarządzanie agentami) zwracają agentom 403.
- Brak uprawnienia: 403. Obiekt spoza zakresu: 404. Nieznany, wygasły lub odwołany klucz albo wstrzymany agent: 401.
- `GET /events?after=<kursor>` zwraca zmiany od kursora (także ludzi), `nextCursor` służy do następnego wywołania. Bez kursora: najnowsze zdarzenia (feed Aktywność w UI).
- `Idempotency-Key` przy POST/PATCH/DELETE: powtórka zwraca zapamiętaną odpowiedź z `Idempotent-Replayed: true`, ten sam klucz z inną treścią daje 422. Klucze żyją 24 h, osobno dla każdego aktora.
- Limity per klucz: `AGENT_RATE_LIMIT` żądań i `AGENT_WRITE_RATE_LIMIT` zapisów na minutę (domyślnie 120 i 30).

| Metoda     | Ścieżka                   | Dostęp                                  |
| ---------- | ------------------------- | --------------------------------------- |
| GET, POST  | `/agents`                 | admin (tylko w aplikacji)               |
| GET, PATCH | `/agents/:id`             | admin: uprawnienia, zakres, wstrzymanie |
| POST       | `/agents/:id/keys`        | admin: nowy klucz (sekret raz)          |
| DELETE     | `/agents/:id/keys/:keyId` | admin: odwołanie klucza                 |
| GET        | `/me`                     | agent i zalogowany                      |
| GET        | `/events`                 | agent i zalogowany                      |
| GET        | `/openapi.json`, `/docs`  | publiczny                               |

## Czas rzeczywisty, webhooki i MCP (faza 4)

Konfiguracja Hermesa i 10 scenariuszy testowych: [docs/hermes.md](docs/hermes.md).

- **MCP**: `POST /api/v1/mcp` (Streamable HTTP, bezstanowy) z kluczem `ap_live_…`. Narzędzia (`search_tasks`, `update_task`, `add_note`, `get_changes_since`…) odpowiadają uprawnieniom agenta i wołają te same serwisy co REST.
- **Webhooki** (`/webhooks`): podpis `X-AP-Signature: t=…,v1=HMAC-SHA256`, 8 prób przez ok. 24 h, dziennik dostarczeń, ping, rotacja sekretu. Dziennik `events` jest outboxem: dispatcher (LISTEN/NOTIFY + kursor w `dispatch_state`) tworzy dostarczenia, BullMQ je wysyła. Restart workera nie gubi zdarzeń.
- **SSE** `GET /api/v1/stream`: tablica, szuflada zadania i listy odświeżają się same; po zerwaniu połączenia `Last-Event-ID` odtwarza pominięte zmiany.
- **Panel agenta**: wywołania i błędy (24 h / 7 / 30 dni), ostatnie błędy, webhooki, rotacja kluczy z okresem przejściowym, lista dozwolonych adresów IP, przypomnienie e-mail 7 dni przed wygaśnięciem klucza.
- **Zadania cykliczne** (co godzinę): czyszczenie kosza po 30 dniach, sprzątanie kluczy idempotencji, sesji i starych dostarczeń, przypomnienia o kluczach.
- Wymaga Redisa (`REDIS_URL`, lokalnie `docker compose up -d redis` na porcie 6380). W dev worker działa w procesie API (`RUN_WORKER=true`), na produkcji jako osobny kontener `worker` (`node dist/worker.js`).

| Metoda             | Ścieżka                                    | Dostęp                                |
| ------------------ | ------------------------------------------ | ------------------------------------- |
| POST               | `/mcp`                                     | agent                                 |
| GET                | `/stream`                                  | agent i zalogowany                    |
| GET, POST          | `/webhooks`                                | agent (swoje), admin (`?agentId=`)    |
| GET, PATCH, DELETE | `/webhooks/:id`                            | agent (swoje), admin                  |
| POST               | `/webhooks/:id/rotate-secret`, `/:id/test` | agent (swoje), admin                  |
| GET, POST          | `/webhooks/:id/deliveries`, `…/:dId/retry` | agent (swoje), admin                  |
| PATCH              | `/agents/:id/keys/:keyId`                  | admin: nazwa, adresy IP               |
| POST               | `/agents/:id/keys/:keyId/rotate`           | admin: rotacja z okresem przejściowym |
| GET                | `/agents/:id/usage?days=1\|7\|30`          | admin: statystyki użycia              |

## Współpraca i jakość UX (faza 5)

- **Komentarze i @wzmianki** pod zadaniami i notatkami (markdown). `@Imię Nazwisko` albo `@Hermes` wysyła powiadomienie; agent dostaje je tylko dla obiektów w swoim zakresie.
- **Powiadomienia**: dzwonek w nagłówku (wzmianki, przypisania, komentarze, propozycje) i e-mail z podsumowaniem nieprzeczytanych po 5 minutach (włączany w dzwonku, zadanie `notification-digest` co minutę).
- **Wyszukiwanie** `GET /search` (tsvector + pg_trgm, tolerancja literówek) i paleta **⌘K / Ctrl+K** z poleceniami.
- **Etykiety, terminy, podzadania** (jeden poziom), filtry `label`, `due`, `parent` i **zapisane filtry** listy zadań.
- **Historia wersji** opisu zadania, notatki i opisu projektu z przywracaniem; **cofanie zmian agenta** z Aktywności.
- **Tryb draft** agenta: zapisy jako propozycje (`change_requests`, HTTP 202) do akceptacji na stronie Propozycje agentów.
- **Ciemny motyw** (jasny / ciemny / systemowy), **skróty klawiszowe** (`?` pomoc, `c`, `/`, `g` + litera), link „Przejdź do treści”. Audyt axe-core (WCAG 2.1 A/AA) wszystkich widoków w obu motywach: 0 naruszeń.
- Migracje `0005_pg_trgm` (rozszerzenie) i `0006_collaboration`.

| Metoda              | Ścieżka                                                   | Dostęp                                             |
| ------------------- | --------------------------------------------------------- | -------------------------------------------------- |
| GET, POST           | `/tasks/:key/comments`, `/notes/:key/comments`            | odczyt / zmiana obiektu                            |
| PATCH, DELETE       | `/comments/:id`                                           | autor (usuwa też admin)                            |
| GET, POST           | `/notifications`, `/notifications/read`                   | zalogowany i agent                                 |
| PATCH               | `/auth/me/preferences`                                    | zalogowany: `notifyEmail`                          |
| GET                 | `/search?q=`                                              | zalogowany i agent (w zakresie)                    |
| GET / PATCH, DELETE | `/labels` / `/labels/:id`                                 | odczyt zadań / zmiana: użytkownik, usuwanie: admin |
| GET, POST, DELETE   | `/saved-filters`                                          | zalogowany (własne)                                |
| GET, POST           | `/{tasks,notes,projects}/:key/revisions`, `…/:id/restore` | odczyt / zmiana obiektu                            |
| GET                 | `/proposals`, `/proposals/:id`, `/proposals/count`        | agent (swoje), ludzie                              |
| POST                | `/proposals/:id/accept`, `/proposals/:id/reject`          | admin, właściciel agenta, lider projektu           |
| POST                | `/events/:seq/revert`                                     | zalogowany z prawem zmiany obiektu                 |

## Utwardzenie i wydanie 1.0 (faza 6)

- **Przegląd OWASP ASVS L2** i poprawki z testami regresji: [docs/bezpieczenstwo.md](docs/bezpieczenstwo.md), testy w `apps/api/test/security.test.ts`.
- **Testy obciążeniowe**: 25 agentów, p95 45,6 ms (próg 200 ms), 0 błędów; skrypt k6 `scripts/load/agents.k6.js` i pomiar `PERF=1 … test/perf.test.ts`: [docs/testy-obciazeniowe.md](docs/testy-obciazeniowe.md).
- **Kopie zapasowe**: `scripts/backup.sh` (pg_dump + pliki, AES-256-GCM, S3, retencja, metryki) i `scripts/restore.sh` (test odtworzenia albo zastąpienie bazy); baza 1,4 GB odtwarza się w 21 s.
- **Obserwowalność bez usług zewnętrznych**: OpenTelemetry (ślady OTLP do Jaegera, metryki Prometheus na `METRICS_PORT`), GlitchTip przez Sentry SDK (`SENTRY_DSN`), alerty Prometheus/Alertmanager, dashboard Grafany; `GET /health/ready` sprawdza bazę i Redis. `docker-compose.observability.yml`.
- **Runbook** z procedurą dla każdego alertu, wydaniem i wycofaniem, odtworzeniem serwera (DR) i rotacją sekretów: [docs/runbook.md](docs/runbook.md).

| Metoda | Ścieżka            | Dostęp                                                      |
| ------ | ------------------ | ----------------------------------------------------------- |
| POST   | `/auth/password`   | zalogowany: zmiana hasła (obecne + nowe), kończy inne sesje |
| POST   | `/auth/logout-all` | zalogowany: koniec wszystkich sesji                         |
| GET    | `/health/ready`    | publiczny: gotowość (baza, Redis)                           |

## Bezpieczeństwo

- Hasła: Argon2id (19 MiB, t=2), minimum 12 znaków. Logowanie liczy hash także dla nieistniejącego konta, żeby czas odpowiedzi nie zdradzał, czy konto istnieje.
- Sesje: losowy token 256 bitów w ciasteczku `HttpOnly; SameSite=Lax` (`Secure` na produkcji). W bazie przechowywany jest tylko skrót SHA-256. Sesja przedłuża się przy aktywności, wygasa po 14 dniach bezczynności i najpóźniej 30 dni po zalogowaniu. Zmiana hasła (z obecnym hasłem) i „Wyloguj ze wszystkich urządzeń”.
- Weryfikacja dwuetapowa (TOTP, RFC 6238) obowiązkowa dla wszystkich ludzi: po haśle kod z aplikacji albo jednorazowy kod zapasowy (10 sztuk, HMAC z `API_KEY_PEPPER`). Sekret szyfrowany AES-256-GCM, ten sam kod nie działa dwa razy. Konto bez TOTP (nowe, po resecie) ma dostęp tylko do konfiguracji konta. Administrator resetuje TOTP innym (kończy ich sesje). ADR-014.
- Konta tworzone przez administratora: losowe hasło tymczasowe pokazane raz, przy pierwszym logowaniu obowiązkowa zmiana hasła i włączenie TOTP.
- Zaproszenia i reset hasła: jednorazowe tokeny (72 h / 1 h). Nowe zaproszenie unieważnia poprzednie. Reset hasła kończy wszystkie sesje.
- CSRF: SameSite=Lax oraz odrzucanie żądań zmieniających dane z obcym nagłówkiem `Origin`.
- Limity: 10 prób na minutę na IP dla logowania, resetu i zaproszeń (`AUTH_RATE_LIMIT`); blokada konta na 15 minut po 10 nieudanych logowaniach (`LOGIN_LOCKOUT_ATTEMPTS`). Popularne i przewidywalne hasła są odrzucane.
- UI: Content-Security-Policy z nonce na każde żądanie, obrazki tylko z własnej domeny, Permissions-Policy; odpowiedzi API z `Cache-Control: no-store`.
- Ochrona ostatniego aktywnego administratora. Zablokowanie konta kończy jego sesje.
- Pliki: pobieranie tylko przez API po sprawdzeniu sesji; inline wyłącznie PNG/JPEG/GIF/WebP, pozostałe jako załącznik z `CSP: sandbox` i `nosniff`; nazwy plików oczyszczane ze ścieżek.
- Klucze API: `ap_live_` + 240 bitów losowości; w bazie tylko HMAC-SHA256 z `API_KEY_PEPPER`. Domyślna ważność 90 dni, odwołanie działa natychmiast.
- Każda zmiana trafia do tabeli `events` w tej samej transakcji: audyt, feed `GET /events`, SSE i webhooki.
- Webhooki: sekret szyfrowany AES-256-GCM (klucz z `API_KEY_PEPPER`), podpis z sygnaturą czasu, bez przekierowań, na produkcji tylko `https://` w sieci publicznej (blokada adresów prywatnych, loopback i link-local sprawdzana w chwili połączenia, odporna na DNS rebinding; `WEBHOOK_ALLOW_PRIVATE`).
- Klucze API: opcjonalna lista dozwolonych adresów IP/CIDR; odrzucone żądania i błędy trafiają do statystyk agenta.

## Wdrożenie

Pełna procedura (pierwsze wdrożenie, wydania, monitoring, backup, odtworzenie): [docs/runbook.md](docs/runbook.md). W skrócie:

`docker-compose.prod.yml` uruchamia Postgres, Redis (z hasłem), jednorazowe migracje, API, worker, web i Caddy (automatyczny TLS; `/api/v1/stream` i `/api/v1/mcp` idą prosto do API bez buforowania). Monitoring dokłada `docker-compose.observability.yml`.
Skopiuj `.env.prod.example` do `.env.prod`, uzupełnij wartości, a potem:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml --env-file .env.prod up -d --build
```

Pierwszy administrator na serwerze:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api node dist/cli/create-admin.js --email anna@firma.pl --name "Anna Nowak"
```

Kopia zapasowa codziennie z cron (test odtworzenia: `./scripts/restore.sh`):

```text
15 2 * * * cd /opt/agents-project && ./scripts/backup.sh >> /var/log/ap-backup.log 2>&1
```
