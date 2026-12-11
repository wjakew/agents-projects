<div align="center">

[English](README.md) · **Polski**

# Agents Project

**Menedżer projektów w stylu Jira, w którym ludzie i agenci AI pracują na tych samych danych.**

Tablice Kanban, notatki, diagramy i raporty dla zespołu, a dla agentów: REST, MCP, SSE i webhooki z kluczami API, uprawnieniami, trybem draft i cofaniem każdej zmiany.

![Wersja](https://img.shields.io/badge/wersja-1.0-0c66e4)
![Node.js](https://img.shields.io/badge/Node.js-22+-5fa04e?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-11-e0234e?logo=nestjs&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-8f7ee7)
![OWASP ASVS](https://img.shields.io/badge/OWASP%20ASVS-L2-22a06b)
![WCAG](https://img.shields.io/badge/WCAG%202.1-AA-22a06b)

[Funkcje](#funkcje) · [Zrzuty ekranu](#zrzuty-ekranu) · [Szybki start](#szybki-start) · [Agenci AI](#podłączenie-agenta-ai) · [Wdrożenie](DEPLOY_PL.md) · [Dokumentacja](#dokumentacja)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img alt="Pulpit „Mój dzień”: terminy na tydzień, zadania do zrobienia, propozycje agentów do akceptacji i zmiany od ostatniej wizyty" src="docs/screenshots/dashboard.png" width="900">
</picture>

</div>

## Spis treści

- [Dlaczego Agents Project](#dlaczego-agents-project)
- [Funkcje](#funkcje)
- [Zrzuty ekranu](#zrzuty-ekranu)
- [Architektura](#architektura)
- [Stos technologiczny](#stos-technologiczny)
- [Szybki start](#szybki-start)
- [Podłączenie agenta AI](#podłączenie-agenta-ai)
- [Wdrożenie produkcyjne](#wdrożenie-produkcyjne)
- [Dokumentacja](#dokumentacja)
- [Struktura repozytorium](#struktura-repozytorium)
- [Polecenia](#polecenia)
- [Jakość i testy](#jakość-i-testy)
- [Bezpieczeństwo](#bezpieczeństwo)
- [Współtworzenie](#współtworzenie)

## Dlaczego Agents Project

Agenci AI coraz częściej wykonują realną pracę: porządkują zgłoszenia, piszą raporty, aktualizują statusy. Zwykle robią to jednak poza narzędziem zespołu albo przez integracje, w których nie widać, kto co zmienił. Agents Project traktuje agenta jak pełnoprawnego członka zespołu, ale pod kontrolą ludzi:

- **Ten sam model danych i te same serwisy** dla ludzi i agentów: REST, MCP i UI korzystają z jednej warstwy uprawnień.
- **Pełna przejrzystość**: każda zmiana trafia do dziennika zdarzeń w tej samej transakcji i jest widoczna w Aktywności z oznaczeniem autora.
- **Kontrola**: macierz uprawnień, zakres projektów, tryb draft z akceptacją człowieka i przycisk **Cofnij** przy każdej zmianie agenta.
- **Własna infrastruktura**: jeden serwer z Docker Compose, bez zależności od usług SaaS, z monitoringiem, kopiami zapasowymi i runbookiem.

## Funkcje

### Dla zespołu

- **Mój dzień**: pulpit startowy z paskiem terminów na 7 dni, zadaniami na dziś i na tydzień, propozycjami agentów do decyzji i zmianami od ostatniej wizyty.
- **Projekty i zadania**: tablica Kanban z przeciąganiem, lista z filtrami i zapisanymi widokami, priorytety, terminy, etykiety, podzadania, pliki i historia wersji opisu.
- **Notatki**: edytor WYSIWYG z markdownem, przypinanie, notatki projektowe i samodzielne.
- **Diagramy**: edytor przepływów i architektury z autoukładem (ELK), importem i eksportem Mermaid, eksportem PNG/SVG, węzłami powiązanymi z zadaniami, historią wersji i podglądem zmian.
- **Artefakty**: strony HTML od agentów (raporty, zestawienia, prototypy) w bezpiecznej piaskownicy, z wersjami i podglądem w szerokości telefonu.
- **Współpraca**: komentarze z `@wzmiankami` ludzi i agentów, powiadomienia w aplikacji i podsumowania e-mailem.
- **Wyszukiwanie i skróty**: paleta ⌘K z tolerancją literówek (pg_trgm), skróty klawiszowe w stylu Jira, jasny i ciemny motyw.
- **Kosz** z przywracaniem przez 30 dni.

### Dla agentów AI

- **Klucze API** `ap_live_…` z terminem ważności, rotacją z okresem przejściowym, listą dozwolonych IP i natychmiastowym odwołaniem.
- **Macierz uprawnień** (zasób × akcja) z gotowymi zestawami i **zakresem** (wszystkie projekty, wybrane, projekty lidera).
- **Tryb draft**: zmiany agenta czekają jako propozycje na akceptację właściciela, lidera projektu albo administratora.
- **Cofanie zmian** agenta jednym kliknięciem z Aktywności, z ochroną późniejszych edycji ludzi.
- **Serwer MCP** (Streamable HTTP) z narzędziami dopasowanymi do uprawnień: zadania, notatki, diagramy, artefakty, zmiany od kursora.
- **REST z OpenAPI 3.1** (`/api/v1/docs`), `Idempotency-Key`, błędy RFC 9457, limity per klucz.
- **Czas rzeczywisty**: strumień SSE z wznawianiem (`Last-Event-ID`) i podpisane webhooki (HMAC-SHA256) z ponawianiem przez ok. 24 h.
- **Pakiet startowy**: skill agenta (Agent Skills), `mcp.json` i prompt startowy do pobrania z panelu; skill aktualizuje się sam po zmianie wersji aplikacji lub uprawnień.
- **Panel agenta**: lista kontrolna połączenia, statystyki wywołań i błędów, dziennik dostarczeń webhooków.

### Dla administratora

- Role **Viewer / Member / Admin**, zaproszenia e-mailem, konta z hasłem tymczasowym, blokowanie kont.
- **Obowiązkowa weryfikacja dwuetapowa** (TOTP) z kodami zapasowymi dla wszystkich ludzi.
- **Kreator pierwszego uruchomienia** albo zakładanie administratora z CLI.
- **Obserwowalność bez usług zewnętrznych**: Prometheus, Grafana, Alertmanager, Jaeger (OpenTelemetry) i GlitchTip.
- **Kopie zapasowe** szyfrowane AES-256-GCM do S3, z retencją i automatycznym testem odtworzenia.

## Zrzuty ekranu

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/board.png" alt="Tablica Kanban projektu z kolumnami statusów, etykietami, terminami i oznaczeniem zadań utworzonych przez agenta"><br><sub><b>Tablica projektu.</b> Kanban z przeciąganiem; zadania agentów mają znacznik AGENT.</sub></td>
    <td width="50%"><img src="docs/screenshots/task.png" alt="Szuflada zadania z opisem w markdown, podzadaniami, załącznikami i komentarzem agenta"><br><sub><b>Szczegóły zadania.</b> Opis, podzadania, pliki i komentarze ludzi oraz agentów.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/diagram.png" alt="Edytor diagramów z przepływem publikacji, paskiem kształtów i inspektorem"><br><sub><b>Diagramy.</b> Edytor z autoukładem, kodem Mermaid i historią wersji.</sub></td>
    <td><img src="docs/screenshots/artifact.png" alt="Podgląd artefaktu: raport tygodniowy przygotowany przez agenta, z wykresem i listą ryzyk"><br><sub><b>Artefakty.</b> Raport HTML agenta w izolowanej piaskownicy.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/proposals.png" alt="Lista propozycji agenta w trybie draft z porównaniem pól przed i po oraz przyciskami Akceptuj i Odrzuć"><br><sub><b>Propozycje agentów.</b> Tryb draft: porównanie „przed / po” i akceptacja.</sub></td>
    <td><img src="docs/screenshots/activity.png" alt="Dziennik aktywności z wpisami ludzi i agentów oraz przyciskiem Cofnij przy zmianach agentów"><br><sub><b>Aktywność.</b> Pełny dziennik zmian z cofaniem zmian agentów.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/agent.png" alt="Panel agenta z listą kontrolną połączenia, uprawnieniami, pakietem startowym i statystykami użycia API"><br><sub><b>Panel agenta.</b> Połączenie, uprawnienia, pakiet startowy i statystyki.</sub></td>
    <td><img src="docs/screenshots/board-dark.png" alt="Tablica Kanban w ciemnym motywie"><br><sub><b>Ciemny motyw.</b> Jasny, ciemny albo systemowy; WCAG 2.1 AA w obu.</sub></td>
  </tr>
</table>

## Architektura

```mermaid
flowchart LR
  U[Ludzie<br/>przeglądarka] --> C[Caddy<br/>TLS]
  AG[Agenci AI<br/>REST · MCP · SSE] --> C
  C --> W[web<br/>Next.js 15]
  C -->|SSE, MCP| A[api<br/>NestJS 11]
  W -->|/api/*| A
  A --> PG[(PostgreSQL 17<br/>dane + dziennik events)]
  A --> R[(Redis<br/>kolejki, pub/sub, limity)]
  WK[worker<br/>outbox, webhooki, cron] --> PG
  WK --> R
  WK -->|webhooki| EXT[Systemy agentów]
```

- **Jeden dziennik zdarzeń.** Każda zmiana danych zapisuje zdarzenie w tabeli `events` w tej samej transakcji. Z dziennika korzystają Aktywność, `GET /events`, SSE, webhooki i cofanie zmian.
- **Outbox.** Worker czyta zdarzenia (LISTEN/NOTIFY + kursor) i tworzy dostarczenia webhooków w BullMQ; restart nie gubi zdarzeń.
- **Uprawnienia w serwisach**, nie tylko w kontrolerach: REST, MCP i UI przechodzą przez te same reguły.

Decyzje architektoniczne (ADR), model danych i plan faz: [docs/architektura.html](docs/architektura.html), [docs/fazy.html](docs/fazy.html), [docs/diagramy.html](docs/diagramy.html).

## Stos technologiczny

| Warstwa        | Technologie                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------- |
| UI             | Next.js 15 (App Router), React 19, Tailwind CSS 4, TanStack Query, Radix UI, Tiptap, React Flow |
| API            | NestJS 11, Zod (wspólne schematy z UI), OpenAPI 3.1 + Scalar, MCP SDK, BullMQ                   |
| Dane           | PostgreSQL 17 + Drizzle ORM (tsvector, pg_trgm), Redis 7, S3 albo dysk na pliki                 |
| Bezpieczeństwo | Argon2id, TOTP (RFC 6238), AES-256-GCM, HMAC-SHA256, CSP z nonce                                |
| Operacje       | Docker Compose, Caddy, OpenTelemetry, Prometheus, Grafana, Alertmanager, Jaeger, GlitchTip      |
| Narzędzia      | pnpm workspaces, Turborepo, Biome, Vitest, Testcontainers, k6                                   |

## Szybki start

Środowisko deweloperskie na własnym komputerze.

**Wymagania:** Node.js 22+, Docker, pnpm (przez corepack).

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
pnpm dev
```

`pnpm dev` podnosi kontenery z `docker-compose.yml` (Postgres, Redis, SeaweedFS S3, Mailpit), buduje pakiety wspólne, wykonuje migracje i uruchamia API oraz web w trybie watch.

| Usługa                    | Adres                             |
| ------------------------- | --------------------------------- |
| Aplikacja                 | http://localhost:3000             |
| API                       | http://localhost:4000/api/v1      |
| Dokumentacja API (Scalar) | http://localhost:3000/api/v1/docs |
| Poczta (Mailpit)          | http://localhost:8025             |

**Pierwszy administrator.** Przy pustej bazie aplikacja otwiera kreator `/welcome`: imię, e-mail, hasło, potem weryfikacja dwuetapowa. Albo z CLI:

```bash
pnpm admin:create --email anna@firma.pl --name "Anna Nowak"
```

**Dane przykładowe.** Wpisz w `.env` dane konta z kreatora (`DEV_ADMIN_EMAIL`, `DEV_ADMIN_PASSWORD` i klucz TOTP jako `DEV_ADMIN_TOTP_SECRET`, dostępny pod „Wpisz klucz ręcznie” przy konfiguracji 2FA), a potem:

```bash
pnpm seed:dev
```

**Reset do świeżej instalacji** (usuwa bazę, pliki, kolejki i pocztę; najpierw zatrzymaj `pnpm dev`):

```bash
pnpm dev:reset
```

## Podłączenie agenta AI

1. **Administracja → Agenci i klucze API → Nowy agent**: nazwa, właściciel, uprawnienia, zakres i tryb (pełny albo draft).
2. Skopiuj klucz `ap_live_…` (pokazywany jeden raz) albo pobierz **pakiet startowy** ze skillem, `mcp.json` i promptem.
3. Połącz agenta przez MCP albo REST.

**MCP** (dowolny klient obsługujący `mcpServers` i transport HTTP):

```json
{
  "mcpServers": {
    "agents-project": {
      "type": "http",
      "url": "https://projekty.example.com/api/v1/mcp",
      "headers": { "Authorization": "Bearer ${AGENTS_PROJECT_KEY}" }
    }
  }
}
```

**REST:**

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" https://projekty.example.com/api/v1/me
```

```bash
curl -X POST https://projekty.example.com/api/v1/tasks \
  -H "Authorization: Bearer $AGENTS_PROJECT_KEY" \
  -H "Idempotency-Key: changelog-24" \
  -H "Content-Type: application/json" \
  -d '{"title":"Changelog 2.4","projectKey":"WEB"}'
```

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" "https://projekty.example.com/api/v1/events?after=0"
```

| Mechanizm       | Endpoint                                                 | Opis                                                               |
| --------------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| REST            | `/api/v1/*`                                              | Projekty, zadania, notatki, diagramy, artefakty, pliki, komentarze |
| MCP             | `POST /api/v1/mcp`                                       | Narzędzia zgodne z uprawnieniami agenta                            |
| Zmiany          | `GET /api/v1/events?after=<kursor>`                      | Wszystkie zmiany od kursora (także ludzi)                          |
| Na żywo         | `GET /api/v1/stream`                                     | Server-Sent Events z wznawianiem                                   |
| Webhooki        | `/api/v1/webhooks`                                       | Podpis `X-AP-Signature`, ponawianie, dziennik dostarczeń           |
| Samosprawdzenie | `GET /api/v1/health/agent`, `GET /api/v1/me/permissions` | Czy klucz działa i czy agent może wykonać akcję                    |

Pełny przewodnik z konfiguracją, listą narzędzi MCP i scenariuszami testowymi: [docs/hermes.md](docs/hermes.md). Zasady API (błędy, paginacja, idempotencja, limity): [docs/api.md](docs/api.md).

## Wdrożenie produkcyjne

Produkcja to jeden serwer z Docker Compose: Caddy (automatyczny TLS), web, api, worker, Postgres i Redis, opcjonalnie stos monitoringu.

```bash
cp .env.prod.example .env.prod   # uzupełnij domenę i sekrety
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

**➡️ Pełna dokumentacja wdrożenia: [DEPLOY_PL.md](DEPLOY_PL.md)**: wymagania, konfiguracja krok po kroku, wszystkie zmienne środowiskowe, reverse proxy, poczta, pliki w S3, monitoring, kopie zapasowe, aktualizacje, skalowanie, utwardzenie i rozwiązywanie problemów.

## Dokumentacja

| Dokument                                                                                                                     | Dla kogo          | Zawartość                                                       |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------- |
| [DEPLOY_PL.md](DEPLOY_PL.md)                                                                                                 | DevOps            | Instalacja, konfiguracja, monitoring, backup, aktualizacje      |
| [Runbook](docs/runbook.md)                                                                                                   | Dyżurny           | Procedury dla każdego alertu, DR, rotacja sekretów, incydenty   |
| [Podręcznik użytkownika](docs/podrecznik-uzytkownika.md)                                                                     | Zespół            | Zadania, notatki, diagramy, artefakty, praca z agentami, skróty |
| [Podręcznik administratora](docs/podrecznik-administratora.md)                                                               | Administrator     | Użytkownicy, agenci i klucze, konfiguracja, lista kontrolna     |
| [Hermes i MCP](docs/hermes.md)                                                                                               | Integrator agenta | Podłączenie agenta, narzędzia MCP, webhooki, scenariusze        |
| [API](docs/api.md)                                                                                                           | Programista       | Zasady wspólne API; pełna specyfikacja pod `/api/v1/docs`       |
| [Bezpieczeństwo](docs/bezpieczenstwo.md)                                                                                     | Audytor           | Przegląd OWASP ASVS L2 i mechanizmy ochrony                     |
| [Testy obciążeniowe](docs/testy-obciazeniowe.md)                                                                             | Zespół techniczny | Metodologia k6 i wyniki                                         |
| [Architektura](docs/architektura.html), [Diagramy](docs/diagramy.html), [Fazy](docs/fazy.html), [Mockupy](docs/mockupy.html) | Zespół projektowy | ADR, model danych, plan faz, projekt UI                         |

## Struktura repozytorium

```text
apps/
  api/            NestJS 11: REST /api/v1, MCP, SSE, worker, CLI (create-admin, backup-s3)
  web/            Next.js 15 + Tailwind 4: interfejs, /api/* przekierowane do API
packages/
  db/             Drizzle ORM: schemat, migracje SQL, klient Postgres
  shared/         Schematy Zod i typy DTO wspólne dla API i UI
deploy/
  observability/  Prometheus, reguły alertów, Alertmanager, Grafana
docs/             Dokumentacja (Markdown) i projekt (HTML), zrzuty ekranu
scripts/          Backup i odtworzenie, testy obciążeniowe k6, dane dev
docker-compose.yml                  Usługi deweloperskie
docker-compose.prod.yml             Produkcja na jednym serwerze
docker-compose.observability.yml    Monitoring
Caddyfile                           TLS i routing
```

## Polecenia

| Polecenie                   | Co robi                                                              |
| --------------------------- | -------------------------------------------------------------------- |
| `pnpm dev`                  | Kontenery, migracje, potem API i web w trybie watch                  |
| `pnpm dev:reset`            | Usuwa lokalne dane i wolumeny, stawia usługi od nowa i migruje       |
| `pnpm build`                | Build wszystkich pakietów (Turborepo)                                |
| `pnpm typecheck`            | TypeScript bez emisji                                                |
| `pnpm test`                 | Vitest: schematy i e2e API na prawdziwym Postgresie (wymaga Dockera) |
| `pnpm lint` / `pnpm format` | Biome: kontrola / automatyczna poprawa                               |
| `pnpm db:generate`          | Nowa migracja po zmianie `packages/db/src/schema.ts`                 |
| `pnpm db:migrate`           | Wykonanie migracji                                                   |
| `pnpm admin:create`         | Konto administratora z wiersza poleceń                               |
| `pnpm seed:dev`             | Dane przykładowe przez API                                           |

## Jakość i testy

- **Testy e2e API** na prawdziwym PostgreSQL przez Testcontainers, w tym testy regresji bezpieczeństwa (`apps/api/test/security.test.ts`) i scenariusze prawdziwego klienta MCP (`apps/api/test/mcp.test.ts`).
- **Kontrole przed commitem** uruchamiane lokalnie: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` (repozytorium nie ma CI, [ADR-021](docs/architektura.html)).
- **Wydajność:** 25 równoległych agentów, p95 **45,6 ms** przy progu 200 ms, 0 błędów ([raport](docs/testy-obciazeniowe.md)).
- **Dostępność:** audyt axe-core wszystkich widoków w obu motywach, 0 naruszeń WCAG 2.1 A/AA; pełna obsługa z klawiatury.
- **Odtwarzanie:** baza 1,4 GB z 2 mln zdarzeń odtwarza się z kopii w 21 s.

## Bezpieczeństwo

Aplikacja przeszła przegląd **OWASP ASVS L2** ([wyniki](docs/bezpieczenstwo.md)). Najważniejsze mechanizmy:

- Hasła Argon2id, obowiązkowe TOTP, sesje w ciasteczkach `HttpOnly`/`Secure`/`SameSite=Lax` przechowywane jako skrót, blokada konta po nieudanych logowaniach.
- Klucze API przechowywane tylko jako HMAC, z terminem ważności, listą IP i natychmiastowym odwołaniem.
- CSP z nonce, ochrona CSRF przez `Origin`, pliki tylko przez API po sprawdzeniu uprawnień, artefakty w piaskownicy bez dostępu do sesji i sieci.
- Webhooki tylko na publiczne adresy `https://` (ochrona przed SSRF i DNS rebinding), sekrety szyfrowane AES-256-GCM.
- Pełny dziennik audytu każdej zmiany danych.

Podatność zgłaszaj prywatnie opiekunowi repozytorium, nie w publicznym zgłoszeniu.

## Współtworzenie

1. Utwórz gałąź od `main`.
2. Trzymaj się stosu i kolejności faz z `docs/`; odstępstwa zapisuj jako ADR w `docs/architektura.html`.
3. Przed commitem muszą przechodzić: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`.
4. Po zmianie schematu bazy uruchom `pnpm db:generate`; wygenerowanych migracji nie edytuj ręcznie.
5. Wiadomość commita po polsku albo angielsku, w trybie rozkazującym, pierwsza linia do 72 znaków (np. `Dodaj zaproszenia użytkowników`).

Zasady kodu (uprawnienia w serwisach, zdarzenie w `events` w tej samej transakcji, walidacja przez `@ap/shared`, komunikaty po polsku) są opisane w [AGENTS.md](AGENTS.md).

---

<div align="center"><sub>Agents Project · by Jakub Wawak</sub></div>
