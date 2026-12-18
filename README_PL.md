<div align="center">

[English](README.md) · **Polski**

# Agents Project

**Menedżer projektów w stylu Jira, w którym ludzie i agenci AI pracują na tych samych danych.**

Tablice Kanban, notatki, diagramy, raporty i czat dla zespołu; REST, MCP, SSE i webhooki dla agentów; wbudowany asystent AI i natywna aplikacja na iPhone i iPad. Każda zmiana agenta przechodzi przez klucze API, uprawnienia, opcjonalny tryb draft i cofanie jednym kliknięciem.

![Wersja](https://img.shields.io/badge/wersja-1.0-0c66e4)
![Node.js](https://img.shields.io/badge/Node.js-22+-5fa04e?logo=nodedotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-11-e0234e?logo=nestjs&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)
![iOS](https://img.shields.io/badge/iOS%20%26%20iPadOS-27-000?logo=apple&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-8f7ee7)
![OWASP ASVS](https://img.shields.io/badge/OWASP%20ASVS-L2-22a06b)
![WCAG](https://img.shields.io/badge/WCAG%202.1-AA-22a06b)

[Funkcje](#funkcje) · [Architektura](#architektura) · [Szybki start](#szybki-start) · [Agenci AI](#podłączenie-agenta-ai) · [Wdrożenie](#wdrożenie) · [Dokumentacja](#dokumentacja)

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
  - [Kontekst systemu](#kontekst-systemu)
  - [Kontenery i moduły](#kontenery-i-moduły)
  - [Dziennik zdarzeń, outbox i czas rzeczywisty](#dziennik-zdarzeń-outbox-i-czas-rzeczywisty)
  - [Jak przechodzi zmiana agenta](#jak-przechodzi-zmiana-agenta)
  - [Wbudowany asystent AI](#wbudowany-asystent-ai)
  - [Aplikacja na iPhone i iPad](#aplikacja-na-iphone-i-ipad)
  - [Model danych](#model-danych)
  - [Kluczowe decyzje (ADR)](#kluczowe-decyzje-adr)
- [Stos technologiczny](#stos-technologiczny)
- [Szybki start](#szybki-start)
- [Podłączenie agenta AI](#podłączenie-agenta-ai)
- [Wdrożenie](#wdrożenie)
- [Dokumentacja](#dokumentacja)
- [Struktura repozytorium](#struktura-repozytorium)
- [Polecenia](#polecenia)
- [Jakość i testy](#jakość-i-testy)
- [Bezpieczeństwo](#bezpieczeństwo)
- [Współtworzenie](#współtworzenie)

## Dlaczego Agents Project

Agenci AI coraz częściej wykonują realną pracę: porządkują zgłoszenia, piszą raporty, aktualizują statusy. Zwykle robią to jednak poza narzędziem zespołu albo przez integracje, w których nie widać, kto co zmienił. Agents Project traktuje agenta jak pełnoprawnego członka zespołu, ale pod kontrolą ludzi:

- **Ten sam model danych i te same serwisy** dla ludzi i agentów: web, aplikacja iOS, REST, MCP i wbudowany asystent korzystają z jednej warstwy uprawnień.
- **Pełna przejrzystość**: każda zmiana trafia do dziennika zdarzeń w tej samej transakcji i jest widoczna w Aktywności z oznaczeniem autora („Agent AI dla Anny Nowak”).
- **Kontrola**: macierz uprawnień, zakres projektów, tryb draft z akceptacją człowieka i przycisk **Cofnij** przy każdej zmianie agenta.
- **Własna infrastruktura**: jeden serwer z Docker Compose, bez zależności od usług SaaS, z monitoringiem, kopiami zapasowymi i runbookiem.

## Funkcje

```mermaid
mindmap
  root((Agents Project))
    Zespół
      Pulpit Mój dzień
      Tablice Kanban i listy zadań
      Notatki WYSIWYG w Markdown
      Diagramy z układem ELK
      Artefakty HTML w piaskownicy
      Czat i Tablica
      Komentarze i wzmianki
      Wyszukiwanie i skróty
      Kosz z przywracaniem 30 dni
    Agenci AI
      Klucze API z zakresem
      Macierz uprawnień
      Tryb draft i propozycje
      Cofanie jednym kliknięciem
      Serwer MCP
      REST z OpenAPI 3.1
      SSE i podpisane webhooki
      Paczka startowa i skill
    Wbudowany asystent
      Zakładka Agent z odpowiedzią na żywo
      Zapytaj agenta przy obiekcie
      Wzmianka Agent AI w komentarzu i czacie
      Claude OpenAI DeepSeek lub zgodny
      Budżety i dziennik użycia
    Mobile
      Natywna aplikacja iPhone i iPad
      Push z akcjami na ekranie blokady
      Widgety ekranu początkowego i blokady
      Odczyt offline i kolejka zapisów
    Utrzymanie
      Obowiązkowe TOTP 2FA
      Prometheus Grafana Jaeger GlitchTip
      Szyfrowane kopie w S3
      Przekaźnik push APNs
```

### Dla zespołu

- **Mój dzień**: strona startowa z paskiem terminów na 7 dni, zadaniami na dziś i na ten tydzień, propozycjami agentów czekającymi na Twoją decyzję i zmianami od ostatniej wizyty.
- **Projekty i zadania**: tablica Kanban z przeciąganiem i podzadaniami, lista z filtrami i zapisanymi widokami, priorytety, terminy, etykiety, załączniki i historia opisu.
- **Notatki**: edytor WYSIWYG (Tiptap) zapisujący Markdown, przypinanie, notatki w projekcie i samodzielne.
- **Diagramy**: przepływy i architektura z automatycznym układem (ELK), import i eksport Mermaid, eksport PNG/SVG, węzły powiązane z zadaniami, historia wersji i podgląd zmian.
- **Artefakty**: strony HTML tworzone przez agentów (raporty, podsumowania, prototypy) w bezpiecznej piaskownicy, z wersjami i podglądem w szerokości telefonu.
- **Czat i Tablica** (ADR-028): kanały publiczne i Tablica z postami dla całego zespołu, wątki jednego poziomu, reakcje, przypinanie, nieprzeczytane i smart linki, np. `#WEB-12` albo `#D-4`, z aktualnym tytułem i statusem zadania, notatki, diagramu czy artefaktu.
- **Współpraca**: komentarze ze `@wzmiankami` ludzi i agentów, powiadomienia w aplikacji, e-mail zbiorczy i push.
- **Wyszukiwanie i skróty**: paleta ⌘K odporna na literówki (pg_trgm), skróty klawiszowe jak w Jirze, jasny i ciemny motyw.
- **Kosz** z przywracaniem przez 30 dni.

### Dla agentów AI

- **Klucze API** `ap_live_…` z terminem ważności, rotacją z okresem przejściowym, listą dozwolonych IP i natychmiastowym odwołaniem.
- **Macierz uprawnień** (zasób × akcja) z presetami oraz **zakres** (wszystkie projekty, wybrane albo prowadzone przez daną osobę).
- **Tryb draft**: zmiany agenta czekają jako propozycje, aż zaakceptuje je właściciel agenta, lider projektu albo administrator.
- **Cofnięcie** dowolnej zmiany agenta z Aktywności jednym kliknięciem, bez nadpisywania późniejszych edycji ludzi.
- **Serwer MCP** (Streamable HTTP) z ok. 50 narzędziami zgodnymi z uprawnieniami agenta: zadania, notatki, diagramy, artefakty, czat, powiadomienia, zmiany od kursora.
- **REST z OpenAPI 3.1** (`/api/v1/docs`), `Idempotency-Key`, błędy RFC 9457, limity per klucz.
- **Czas rzeczywisty**: strumień SSE ze wznawianiem (`Last-Event-ID`) i podpisane webhooki (HMAC-SHA256) ponawiane przez ok. 24 godziny, także dla powiadomień i czatu (ADR-024).
- **Paczka startowa**: skill agenta (format Agent Skills), `mcp.json` i prompt startowy do pobrania z panelu; skill aktualizuje się sam po zmianie wersji aplikacji lub uprawnień agenta.
- **Pulpit agenta**: lista kontrolna połączenia, statystyki wywołań i błędów, dziennik dostarczeń webhooków.

### Wbudowany asystent AI (Agent AI)

Każda osoba ma asystenta, który robi w aplikacji to samo, co ona sama (ADR-029):

- Zakładka **Agent** z rozmowami, odpowiedzią na żywo, krokami narzędzi (co przeczytał i zmienił), kartami utworzonych obiektów i potwierdzaniem działań nieodwracalnych.
- **Zapytaj agenta** przy zadaniu, projekcie, notatce albo diagramie: rozmowa startuje z tym obiektem w kontekście.
- **Wzmianka `@Agent AI`** w komentarzach i na czacie: asystent wykonuje prośbę i odpowiada w tym samym wątku, widocznym dla wszystkich.
- Asystent działa **z uprawnieniami osoby, która go poprosiła**; w Aktywności widać „Agent AI dla …”.
- Administrator wybiera **dostawcę**: Anthropic (Claude), OpenAI, DeepSeek albo dowolny zgodny z API OpenAI (OpenRouter, Mistral, Ollama, vLLM, Azure OpenAI), ustala miesięczne budżety, dzienne limity na osobę i limity kroków oraz widzi użycie, koszty i każdy przebieg.

### Aplikacja na iPhone i iPad

Natywna aplikacja SwiftUI (iOS i iPadOS 27) w [`agents-project-ios`](agents-project-ios/README.md), korzystająca z tego samego REST API:

- Mój dzień, zadania i tablice, projekty, notatki, diagramy, artefakty, propozycje, aktywność z cofaniem, kosz, czat, Agent AI i wszystkie panele administracji.
- **Powiadomienia push** z akcjami na ekranie blokady, **widgety** ekranu początkowego i blokady (ADR-030), odczyt bez sieci i kolejka prostych zapisów.
- Na iPadzie: lista i szczegóły obok siebie, wiele okien, przeciąganie, skróty klawiszowe i polecenia w pasku menu.
- Telefon łączy się kodem QR z **Administracja → Aplikacja mobilna**; sesje są związane z kluczem w Secure Enclave (DPoP) i opcjonalnie z App Attest.

### Dla administratora

- Role **Viewer / Member / Admin**, zaproszenia e-mailem, konta z hasłem tymczasowym, blokowanie kont, samodzielne usunięcie konta przez anonimizację (ADR-027).
- **Obowiązkowa weryfikacja dwuetapowa** (TOTP) z kodami zapasowymi dla każdej osoby; step-up przy wrażliwych zmianach administracyjnych.
- **Panele**: użytkownicy, agenci i klucze, aplikacja mobilna (klucze aplikacji, zasady, push), poczta i powiadomienia (SMTP, szablony, blokady adresów) oraz Agent AI.
- **Kreator pierwszego uruchomienia** w przeglądarce albo pierwszy administrator z CLI.
- **Obserwowalność bez usług zewnętrznych**: Prometheus, Grafana, Alertmanager, Jaeger (OpenTelemetry) i GlitchTip.
- **Kopie zapasowe** szyfrowane AES-256-GCM do S3, z retencją i automatycznym testem odtworzenia.

## Zrzuty ekranu

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/board.png" alt="Tablica Kanban projektu z kolumnami statusów, etykietami, terminami i oznaczeniem zadań utworzonych przez agenta"><br><sub><b>Tablica projektu.</b> Kanban z przeciąganiem; zadania od agentów mają znacznik AGENT.</sub></td>
    <td width="50%"><img src="docs/screenshots/task.png" alt="Szuflada zadania z opisem w Markdown, podzadaniami, załącznikami i komentarzem agenta"><br><sub><b>Szczegóły zadania.</b> Opis, podzadania, pliki oraz komentarze ludzi i agentów.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/diagram.png" alt="Edytor diagramu z przepływem publikacji, paskiem kształtów i inspektorem"><br><sub><b>Diagramy.</b> Edytor z auto-układem, kodem Mermaid i historią wersji.</sub></td>
    <td><img src="docs/screenshots/artifact.png" alt="Podgląd artefaktu: raport tygodniowy przygotowany przez agenta, z wykresem i listą ryzyk"><br><sub><b>Artefakty.</b> Raport HTML agenta w izolowanej piaskownicy.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/proposals.png" alt="Propozycje agenta w trybie draft z porównaniem pól przed i po oraz przyciskami Akceptuj i Odrzuć"><br><sub><b>Propozycje agentów.</b> Tryb draft: porównanie przed i po oraz akceptacja.</sub></td>
    <td><img src="docs/screenshots/activity.png" alt="Dziennik aktywności z wpisami ludzi i agentów oraz przyciskiem Cofnij przy zmianach agenta"><br><sub><b>Aktywność.</b> Pełny dziennik zmian z cofaniem zmian agentów.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/agent.png" alt="Pulpit agenta z listą kontrolną połączenia, uprawnieniami, paczką startową i statystykami API"><br><sub><b>Pulpit agenta.</b> Połączenie, uprawnienia, paczka startowa i statystyki.</sub></td>
    <td><img src="docs/screenshots/board-dark.png" alt="Tablica Kanban w ciemnym motywie"><br><sub><b>Ciemny motyw.</b> Jasny, ciemny albo systemowy; WCAG 2.1 AA w obu.</sub></td>
  </tr>
</table>

## Architektura

**Modularny monolit** (ADR-001): jedna aplikacja NestJS z wyraźnie wydzielonymi modułami, uruchamiana jako dwa procesy z tego samego obrazu (`api` obsługuje HTTP, `worker` kolejki, outbox i przebiegi asystenta). UI w Next.js to cienki klient tego samego REST API, z którego korzystają agenci i aplikacja iOS.

### Kontekst systemu

```mermaid
flowchart LR
  subgraph clients[Klienci]
    P["Ludzie<br/>przeglądarka"]
    M["Ludzie<br/>aplikacja iPhone i iPad"]
    X["Zewnętrzni agenci AI<br/>REST · MCP · SSE"]
  end

  AP["Agents Project<br/>jeden serwer self-hosted"]

  subgraph ext[Usługi zewnętrzne]
    LLM["Dostawca LLM<br/>Claude · OpenAI · DeepSeek · zgodny"]
    SMTP["Serwer SMTP"]
    S3["Magazyn zgodny z S3<br/>pliki i kopie"]
    RELAY["Przekaźnik push<br/>agents-project-push-api"]
    APNS["Apple Push<br/>Notification service"]
    HOOK["Systemy agentów<br/>odbiorcy webhooków"]
  end

  P -->|HTTPS| AP
  M -->|"HTTPS + DPoP"| AP
  X -->|"Bearer ap_live_…"| AP
  AP -->|przebiegi Agenta AI| LLM
  AP -->|zaproszenia, e-maile zbiorcze| SMTP
  AP -.->|opcjonalnie| S3
  AP -->|"podpisane webhooki (HMAC)"| HOOK
  AP -->|"bezpośrednio (klucz .p8)"| APNS
  AP -.->|"albo przez przekaźnik (klucz ap_rly_)"| RELAY
  RELAY --> APNS
  APNS --> M
```

### Kontenery i moduły

```mermaid
flowchart TB
  C["Caddy<br/>automatyczny TLS, HSTS"]

  subgraph webc[web · Next.js 15]
    UI["UI App Router<br/>React 19 · Tailwind 4 · TanStack Query"]
    PX["proxy /api/*"]
  end

  subgraph apic[api · NestJS 11]
    direction TB
    AUTH["auth · users · invitations<br/>sesje, TOTP, step-up"]
    WORK["work<br/>projekty, zadania, notatki,<br/>diagramy, artefakty, pliki"]
    COL["collab · chat<br/>komentarze, propozycje, rewizje,<br/>kanały, Tablica"]
    AGT["agents · self<br/>klucze, uprawnienia, zakres, użycie"]
    MCP["mcp<br/>serwer Streamable HTTP"]
    AST["assistant<br/>rozmowy, przebiegi przez SSE"]
    MOB["mobile<br/>klucze aplikacji, DPoP, App Attest, urządzenia"]
    RT["realtime · events<br/>strumień SSE, feed zmian"]
    ADM["mail · onboarding · audit<br/>dashboard · webhooks"]
  end

  subgraph wk[worker · ten sam obraz]
    DSP["dispatcher<br/>LISTEN/NOTIFY + kursor"]
    Q["procesory BullMQ<br/>webhooki · push · poczta · konserwacja"]
    RUN["wykonawca asystenta<br/>pętla narzędzi + adaptery LLM"]
  end

  PG[("PostgreSQL 17<br/>dane + dziennik events")]
  RD[("Redis 7<br/>kolejki, pub/sub, limity")]
  FS[("Pliki<br/>wolumen albo S3")]

  C --> UI
  C -->|"/api/v1/stream, /api/v1/mcp<br/>bez buforowania"| apic
  UI --> PX --> apic
  apic --> PG
  apic --> RD
  apic --> FS
  DSP --> PG
  DSP --> RD
  Q --> RD
  RUN --> PG
  RUN --> RD
```

Uprawnienia są sprawdzane **w serwisach**, nie tylko w kontrolerach, więc UI, REST, MCP, aplikacja iOS i wbudowany asystent podlegają dokładnie tym samym regułom. Wejście waliduje się schematami Zod z `@ap/shared`, które importuje też UI.

### Dziennik zdarzeń, outbox i czas rzeczywisty

Każda zmiana danych zapisuje wiersz w `events` **w tej samej transakcji** (ADR-004, ADR-010). Ta jedna tabela zasila Aktywność, `GET /events`, SSE, webhooki, powiadomienia, push, e-maile zbiorcze i cofanie. Worker czyta ją jak outbox, więc restart nigdy nie gubi zdarzeń.

```mermaid
sequenceDiagram
  autonumber
  participant Cl as Klient (UI, agent, aplikacja)
  participant API as api
  participant PG as PostgreSQL
  participant W as worker (dispatcher)
  participant R as Redis
  participant Ext as Webhooki / APNs / SMTP

  Cl->>API: PATCH /api/v1/tasks/WEB-12
  API->>API: sprawdzenie uprawnień w serwisie
  API->>PG: BEGIN · UPDATE tasks · INSERT events · COMMIT
  PG-->>W: NOTIFY (po commicie)
  API-->>Cl: 200 OK
  W->>PG: odczyt zdarzeń po kursorze
  W->>PG: powiadomienia, wiersze dostarczeń
  W->>R: publikacja na kanał SSE
  W->>R: zadania webhooków, push i poczty
  R-->>API: wiadomość pub/sub
  API-->>Cl: zdarzenie SSE do każdego otwartego strumienia
  R-->>W: zadanie BullMQ
  W->>Ext: dostarczenie (podpis HMAC, ponawianie przez ok. 24 h)
```

### Jak przechodzi zmiana agenta

```mermaid
flowchart TD
  A["Żądanie z Bearer ap_live_…<br/>REST albo narzędzie MCP"] --> K{"Klucz poprawny<br/>i ważny?"}
  K -- nie --> E401["401 problem+json"]
  K -- tak --> IP{"Adres IP<br/>na liście dozwolonych?"}
  IP -- nie --> E403a["403 problem+json"]
  IP -- tak --> L{"Limit żądań<br/>per klucz i IP"}
  L -- przekroczony --> E429["429 + Retry-After"]
  L -- ok --> P{"Macierz uprawnień<br/>zasób × akcja"}
  P -- brak --> E403["403 problem+json"]
  P -- ok --> S{"Projekt w zakresie<br/>agenta?"}
  S -- nie --> E404["404, obiekt pozostaje niewidoczny"]
  S -- tak --> D{"Tryb agenta"}
  D -- pełny --> W["Zmiana zapisana<br/>+ zdarzenie w tej samej transakcji"]
  D -- draft --> CR["Propozycja zapisana<br/>(change_requests)"]
  CR --> H{"Decyzja właściciela,<br/>lidera projektu albo admina"}
  H -- akceptuj --> W
  H -- odrzuć --> X["Propozycja zamknięta"]
  W --> ACT["Wpis w Aktywności z przyciskiem Cofnij"]
  ACT -.->|cofnij| U["Przywrócenie tylko pól,<br/>których nikt potem nie zmienił"]
```

### Wbudowany asystent AI

Asystent to wbudowany principal rodzaju agent, bez kluczy API. Zawsze działa w imieniu konkretnej osoby, więc serwisy widzą jej rolę, uprawnienia i zakres projektów. Narzędzia pochodzą z tego samego rejestru co serwer MCP, więc nowe narzędzie działa od razu w obu miejscach.

```mermaid
sequenceDiagram
  autonumber
  actor U as Osoba
  participant API as api
  participant PG as PostgreSQL
  participant W as worker (wykonawca asystenta)
  participant LLM as Dostawca LLM
  participant R as Redis

  U->>API: POST /assistant/conversations/{id}/messages
  API->>PG: wiadomość + assistant_run (queued), NOTIFY
  API-->>U: 202 + id przebiegu
  U->>API: GET /assistant/runs/{id}/stream (SSE)
  PG-->>W: NOTIFY budzi wykonawcę
  loop do 12 kroków, w budżecie i limicie zapisów
    W->>LLM: wiadomości + narzędzia (JSON Schema ze schematów Zod)
    LLM-->>W: fragmenty tekstu i wywołania narzędzi
    W->>PG: narzędzie jako „Agent AI dla osoby”<br/>+ zdarzenia + dziennik wywołań
    W->>R: text.delta, tool.started, tool.finished
    R-->>API: pub/sub
    API-->>U: zdarzenia SSE
  end
  alt działanie nieodwracalne (usunięcie, ponad 5 obiektów, post na Tablicy)
    W->>R: confirm.required
    API-->>U: karta Wykonaj / Anuluj
  end
  W->>PG: zużycie i koszt, koniec przebiegu
  W->>R: run.finished
```

Wzmianki `@Agent AI` w komentarzach i na czacie idą tą samą kolejką; odpowiedź trafia do tego samego wątku ze wzmianką osoby, która prosiła.

### Aplikacja na iPhone i iPad

Aplikacja używa tego samego REST `/api/v1` co przeglądarka. Moduł `/mobile` dodaje tylko połączenie, logowanie, sesje, urządzenia i push ([integracja](docs/aplikacja-ios.md), kontrakt: `GET /api/v1/mobile/openapi.json`, ADR-022 i ADR-025).

```mermaid
sequenceDiagram
  autonumber
  actor Adm as Administrator
  participant App as Aplikacja iOS
  participant API as api
  participant Apple as App Attest / APNs

  Adm->>App: kod QR agentsproject://connect?server=…&key=ap_app_…
  App->>API: GET /mobile/server (id instancji, wersje, zegar)
  App->>API: POST /mobile/handshake (X-App-Key)
  App->>App: klucz P-256 w Secure Enclave
  App->>API: POST /mobile/attest/challenge
  App->>Apple: attestKey(challenge + odcisk klucza DPoP)
  App->>API: POST /mobile/auth/login (e-mail, hasło, TOTP, poświadczenie, DPoP)
  API-->>App: tokeny dostępu i odświeżania związane z kluczem urządzenia
  App->>API: REST /api/v1/* i /stream z dowodami DPoP
  API->>Apple: push (bezpośrednio albo przez przekaźnik wydawcy)
  Apple-->>App: powiadomienie z akcjami na ekranie blokady
```

**Przekaźnik push** [`agents-project-push-api`](agents-project-push-api/README.md) (ADR-031) trzyma klucz APNs `.p8` wydawcy, więc serwery innych organizacji wysyłają powiadomienia, mając tylko adres przekaźnika i klucz klienta `ap_rly_…`. Nigdy nie zapisuje w logach treści powiadomień ani pełnych tokenów urządzeń.

### Model danych

Uproszczony widok głównych tabel z [`packages/db/src/schema.ts`](packages/db/src/schema.ts) (Drizzle ORM, ok. 50 tabel):

```mermaid
erDiagram
  principals ||--o| users : "jest osobą"
  principals ||--o| agents : "jest agentem"
  agents ||--o{ api_keys : ma
  agents ||--o{ agent_projects : "zakres"
  projects ||--o{ project_members : ma
  principals ||--o{ project_members : "członek"
  projects ||--o{ tasks : zawiera
  tasks ||--o{ tasks : "podzadania"
  tasks ||--o{ task_labels : etykiety
  labels ||--o{ task_labels : ""
  projects ||--o{ notes : ""
  projects ||--o{ diagrams : ""
  projects ||--o{ artifacts : ""
  artifacts ||--o{ artifact_versions : ""
  tasks ||--o{ comments : ""
  tasks ||--o{ attachments : ""
  principals ||--o{ change_requests : "proponuje (draft)"
  principals ||--o{ events : "autor"
  events ||--o{ notifications : "rozchodzi się do"
  agents ||--o{ webhooks : "subskrybuje"
  webhooks ||--o{ webhook_deliveries : ""
  chat_channels ||--o{ chat_messages : ""
  chat_messages ||--o{ chat_messages : "wątek"
  chat_messages ||--o{ chat_reactions : ""
  users ||--o{ assistant_conversations : ""
  assistant_conversations ||--o{ assistant_runs : ""
  assistant_runs ||--o{ assistant_tool_calls : ""
  users ||--o{ mobile_devices : ""
  mobile_devices ||--o{ push_deliveries : ""

  events {
    bigint id PK "kursor feedu, SSE i outboxa"
    uuid actor_id
    text type "task.updated, chat_message.created, ..."
    jsonb data "różnica, onBehalfOf"
  }
```

Ludzie i agenci dzielą tabelę `principals` (ADR-003), więc przypisania, komentarze, wzmianki i audyt działają dla obu tak samo.

### Kluczowe decyzje (ADR)

Pełna lista z uzasadnieniami: [docs/architektura.html](docs/architektura.html). Najważniejsze:

| ADR     | Decyzja                                                                                 |
| ------- | --------------------------------------------------------------------------------------- |
| 001     | Modularny monolit zamiast mikroserwisów                                                 |
| 002     | REST + MCP zamiast GraphQL                                                              |
| 003     | Agent jest principalem, tak jak osoba                                                   |
| 004/010 | Tabela `events` jako outbox; worker BullMQ; MCP w API                                   |
| 005     | Wyszukiwanie pełnotekstowe PostgreSQL (tsvector, pg_trgm) zamiast Elasticsearch         |
| 009     | Uprawnienia na agencie, klucze je dziedziczą                                            |
| 012     | Obserwowalność self-hosted, bez SaaS                                                    |
| 014     | Obowiązkowe TOTP i konta zakładane przez administratora                                 |
| 017/019 | Diagramy jako dokumenty JSON z układem po stronie serwera; artefakty HTML w piaskownicy |
| 021     | Bez CI/CD w repozytorium: sprawdzenia lokalnie przed każdym commitem                    |
| 022/025 | API mobilne: klucze aplikacji, sesje DPoP, APNs; jeden kontrakt OpenAPI dla aplikacji   |
| 028     | Czat i Tablica dla ludzi i agentów                                                      |
| 029     | Wbudowany asystent AI z dostawcą wybieranym przez administratora                        |
| 030     | Widgety iOS czytają migawkę z grupy aplikacji, nigdy sieć                               |
| 031     | Przekaźnik push wydawcy trzyma klucz APNs                                               |

## Stos technologiczny

| Warstwa        | Technologie                                                                                          |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| UI             | Next.js 15 (App Router), React 19, Tailwind CSS 4, TanStack Query, Radix UI, Tiptap, React Flow, ELK |
| API            | NestJS 11, Zod (schematy wspólne z UI), OpenAPI 3.1 + Scalar, MCP SDK, BullMQ                        |
| AI             | `@anthropic-ai/sdk` (prompt caching), `openai` (OpenAI, DeepSeek i zgodne), własna pętla narzędzi    |
| Dane           | PostgreSQL 17 + Drizzle ORM (tsvector, pg_trgm), Redis 7, S3 albo dysk lokalny na pliki              |
| Mobile         | SwiftUI (iOS 27), swift-openapi-generator, WidgetKit, Secure Enclave, App Attest, APNs               |
| Bezpieczeństwo | Argon2id, TOTP (RFC 6238), DPoP (RFC 9449), AES-256-GCM, HMAC-SHA256, CSP z nonce                    |
| Utrzymanie     | Docker Compose, Caddy, OpenTelemetry, Prometheus, Grafana, Alertmanager, Jaeger, GlitchTip           |
| Narzędzia      | pnpm workspaces, Turborepo, Biome, Vitest, Testcontainers, k6                                        |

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

`pnpm dev` podnosi kontenery z `docker-compose.yml`, buduje pakiety wspólne, wykonuje migracje i uruchamia API oraz web w trybie watch:

```mermaid
flowchart LR
  D["pnpm dev"] --> DC["docker compose up --wait<br/>Postgres :5433 · Redis :6380<br/>SeaweedFS S3 :8333 · Mailpit :8025"]
  DC --> B["build @ap/shared, @ap/db"]
  B --> MG["db:migrate"]
  MG --> T["turbo run dev"]
  T --> API["api :4000<br/>(z workerem w tym samym procesie)"]
  T --> WEB["web :3000"]
```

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

**Aplikacja iOS z lokalnym serwerem:** zob. [`agents-project-ios/README.md`](agents-project-ios/README.md) (klucz aplikacji w Administracja → Aplikacja mobilna, potem kod QR).

## Podłączenie agenta AI

1. **Administracja → Agenci i klucze API → Nowy agent**: nazwa, właściciel, uprawnienia, zakres i tryb (pełny albo draft).
2. Skopiuj klucz `ap_live_…` (pokazywany tylko raz) albo pobierz **paczkę startową** ze skillem, `mcp.json` i promptem.
3. Podłącz agenta przez MCP albo REST.

**MCP** (dowolny klient obsługujący `mcpServers` z transportem HTTP):

```json
{
  "mcpServers": {
    "agents-project": {
      "type": "http",
      "url": "https://projekty.firma.pl/api/v1/mcp",
      "headers": { "Authorization": "Bearer ${AGENTS_PROJECT_KEY}" }
    }
  }
}
```

**REST:**

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" https://projekty.firma.pl/api/v1/me
```

```bash
curl -X POST https://projekty.firma.pl/api/v1/tasks \
  -H "Authorization: Bearer $AGENTS_PROJECT_KEY" \
  -H "Idempotency-Key: changelog-24" \
  -H "Content-Type: application/json" \
  -d '{"title":"Changelog 2.4","projectKey":"WEB"}'
```

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" "https://projekty.firma.pl/api/v1/events?after=0"
```

| Mechanizm       | Endpoint                                                 | Opis                                                                     |
| --------------- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| REST            | `/api/v1/*`                                              | Projekty, zadania, notatki, diagramy, artefakty, pliki, komentarze, czat |
| MCP             | `POST /api/v1/mcp`                                       | Narzędzia zgodne z uprawnieniami agenta                                  |
| Zmiany          | `GET /api/v1/events?after=<kursor>`                      | Wszystkie zmiany od kursora (także ludzi)                                |
| Na żywo         | `GET /api/v1/stream`                                     | Server-Sent Events ze wznawianiem                                        |
| Webhooki        | `/api/v1/webhooks`                                       | Podpis `X-AP-Signature`, ponawianie, dziennik dostarczeń                 |
| Samosprawdzenie | `GET /api/v1/health/agent`, `GET /api/v1/me/permissions` | Czy klucz działa i czy agent może wykonać akcję                          |

Pełny przewodnik z konfiguracją, listą narzędzi MCP i scenariuszami testów: [docs/hermes.md](docs/hermes.md). Konwencje API (błędy, paginacja, idempotencja, limity): [docs/api.md](docs/api.md).

## Wdrożenie

Produkcja działa na **jednym serwerze z Docker Compose** (ADR-006, ADR-013): Caddy z automatycznym TLS, `web`, `api`, `worker`, jednorazowe zadanie `migrate`, PostgreSQL i Redis. Stos monitoringu i przekaźnik push to opcjonalne dodatki.

```mermaid
flowchart TB
  NET(("Internet<br/>:80 / :443"))

  subgraph host[Serwer · docker-compose.prod.yml]
    direction TB
    CAD["caddy<br/>TLS (Let's Encrypt), HSTS"]
    WEB["web<br/>Next.js standalone :3000"]
    API["api<br/>NestJS :4000<br/>RUN_WORKER=false"]
    WRK["worker<br/>node dist/worker.js"]
    MIG["migrate<br/>jednorazowo, przed api i workerem"]
    PG[("postgres:17<br/>wolumen pgdata")]
    RD[("redis:7 · AOF<br/>wolumen redisdata")]
    UP[("wolumen uploads<br/>albo S3")]
    PUSH["push-api :4100<br/>profil push, tylko sieć Dockera"]
  end

  subgraph obs[Opcjonalnie · docker-compose.observability.yml]
    PROM["Prometheus + 12 reguł alertów"]
    AM["Alertmanager"]
    GRAF["Grafana"]
    JAE["Jaeger (OTLP)"]
    GT["GlitchTip"]
    EXP["eksportery postgres, redis i node"]
  end

  BK["scripts/backup.sh (cron)<br/>pg_dump + pliki, AES-256-GCM"]
  S3B[("bucket S3<br/>szyfrowane kopie")]

  NET --> CAD
  CAD -->|"/"| WEB
  CAD -->|"/api/v1/stream, /api/v1/mcp"| API
  WEB -->|"/api/*"| API
  MIG --> PG
  API --> PG
  API --> RD
  API --> UP
  WRK --> PG
  WRK --> RD
  WRK -.->|push przez przekaźnik| PUSH
  PROM -.-> API
  PROM -.-> WRK
  PROM -.-> EXP
  PROM --> AM
  GRAF --> PROM
  API -.->|ślady| JAE
  API -.->|błędy| GT
  BK --> PG
  BK --> S3B
```

```bash
cp .env.prod.example .env.prod   # uzupełnij domenę i sekrety
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Wydanie, od lokalnego commita do działającego serwera:

```mermaid
flowchart LR
  C["Sprawdzenia lokalne<br/>lint · build · typecheck · test"] --> T["tag wydania<br/>np. v1.0.1"]
  T --> BK["backup.sh na serwerze"]
  BK --> CO["git fetch --tags<br/>git checkout v1.0.1"]
  CO --> UPD["docker compose up -d --build"]
  UPD --> M["migrate przed api i workerem"]
  M --> H{"/api/v1/health/ready"}
  H -- ok --> W["obserwuj Grafanę i GlitchTip<br/>przez 15 minut"]
  H -- błąd --> RB["poprzedni tag;<br/>przy zmianie schematu odtworzenie kopii"]
```

| Temat            | W skrócie                                                                             |
| ---------------- | ------------------------------------------------------------------------------------- |
| Minimalny serwer | 2 vCPU, 4 GB RAM (więcej ze stosem monitoringu)                                       |
| Pliki            | Domyślnie wolumen Dockera; `STORAGE_DRIVER=s3` dla S3, R2 albo SeaweedFS              |
| Kopie zapasowe   | RPO 24 h, RTO 4 h; baza 1,4 GB z 2 mln zdarzeń odtwarza się w 21 s                    |
| Monitoring       | Grafana, Prometheus, Alertmanager, Jaeger i GlitchTip przez tunel SSH                 |
| Push             | Bezpośrednio kluczem `.p8` albo przez przekaźnik wydawcy (profil `push`)              |
| Skalowanie       | Najpierw w górę; `api` jest bezstanowe i skaluje się poziomo, `worker` w jednej kopii |

**➡️ Pełna instrukcja wdrożenia: [DEPLOY_PL.md](DEPLOY_PL.md)**: wymagania, instalacja krok po kroku, wszystkie zmienne środowiskowe, reverse proxy, poczta, pliki w S3, przekaźnik push, monitoring, kopie zapasowe, aktualizacje, skalowanie, utwardzanie i rozwiązywanie problemów. Procedury dyżurne dla każdego alertu: [runbook](docs/runbook.md). Instancja demo dla App Review: [docs/instancja-demo.md](docs/instancja-demo.md).

## Dokumentacja

| Dokument                                                                                                                     | Dla kogo             | Zawartość                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------- |
| [DEPLOY_PL.md](DEPLOY_PL.md) ([EN](DEPLOY.md))                                                                               | DevOps               | Instalacja, konfiguracja, monitoring, kopie, aktualizacje                         |
| [Runbook](docs/runbook.md)                                                                                                   | Dyżur                | Procedury dla każdego alertu, odtworzenie serwera, rotacja sekretów, incydenty    |
| [Podręcznik użytkownika](docs/podrecznik-uzytkownika.md)                                                                     | Zespół               | Zadania, notatki, diagramy, artefakty, czat, Agent AI, aplikacja iOS, skróty      |
| [Podręcznik administratora](docs/podrecznik-administratora.md)                                                               | Administratorzy      | Użytkownicy, agenci i klucze, aplikacja mobilna, poczta, Agent AI, lista startowa |
| [Hermes i MCP](docs/hermes.md)                                                                                               | Integratorzy agentów | Podłączenie agenta, narzędzia MCP, webhooki, scenariusze                          |
| [API](docs/api.md)                                                                                                           | Programiści          | Konwencje całego API; pełna specyfikacja pod `/api/v1/docs`                       |
| [Czat i Tablica](docs/czat.md)                                                                                               | Zespół projektu      | Zakres, model danych, uprawnienia i API czatu (ADR-028)                           |
| [Agent AI](docs/agent-ai.md)                                                                                                 | Zespół projektu      | Wbudowany asystent: decyzje, fazy, dostawcy, limity (ADR-029)                     |
| [Integracja aplikacji iOS](docs/aplikacja-ios.md)                                                                            | Programiści iOS      | Połączenie, DPoP, App Attest, sesje, push                                         |
| [Instancja demo](docs/instancja-demo.md)                                                                                     | Właściciel wydania   | Serwer dla App Review: konta, codzienny reset, klucze aplikacji                   |
| [Bezpieczeństwo](docs/bezpieczenstwo.md)                                                                                     | Audytorzy            | Przegląd OWASP ASVS L2 i mechanizmy ochrony                                       |
| [Testy obciążeniowe](docs/testy-obciazeniowe.md)                                                                             | Inżynierowie         | Metodyka k6 i wyniki                                                              |
| [Architektura](docs/architektura.html), [Diagramy](docs/diagramy.html), [Fazy](docs/fazy.html), [Mockupy](docs/mockupy.html) | Zespół projektu      | ADR, model danych, plan faz, projekt UI                                           |

## Struktura repozytorium

```mermaid
flowchart LR
  shared["packages/shared<br/>schematy Zod, typy DTO"]
  db["packages/db<br/>schemat Drizzle, migracje"]
  api["apps/api<br/>NestJS: REST, MCP, SSE, worker, CLI"]
  web["apps/web<br/>UI w Next.js"]
  ios["agents-project-ios<br/>aplikacja SwiftUI (osobny projekt)"]
  relay["agents-project-push-api<br/>przekaźnik push (osobny projekt)"]

  shared --> db
  shared --> api
  shared --> web
  db --> api
  api -.->|"kontrakt OpenAPI aplikacji"| ios
  api -.->|"kopia klienta APNs"| relay
```

```text
apps/
  api/                       NestJS 11: REST /api/v1, MCP, SSE, worker, CLI (create-admin, backup-s3)
  web/                       Next.js 15 + Tailwind 4: interfejs; /api/* przekazywane do API
packages/
  db/                        Drizzle ORM: schemat, migracje SQL, klient Postgresa
  shared/                    Schematy Zod i typy DTO wspólne dla API i UI
agents-project-ios/          Natywna aplikacja iPhone i iPad (projekt Xcode, pakiet APKit, widgety)
agents-project-push-api/     Przekaźnik push APNs wydawcy aplikacji (własny package.json)
deploy/
  observability/             Prometheus, reguły alertów, Alertmanager, Grafana
  push/                      Klucz i lista klientów przekaźnika (poza gitem)
docs/                        Dokumentacja (Markdown) i projekt (HTML), zrzuty ekranu
scripts/                     Backup i odtworzenie, testy k6, dane deweloperskie
docker-compose.yml                  Usługi deweloperskie
docker-compose.prod.yml             Produkcja na jednym serwerze
docker-compose.observability.yml    Monitoring
Caddyfile                           TLS i routing
```

## Polecenia

| Polecenie                   | Co robi                                                                    |
| --------------------------- | -------------------------------------------------------------------------- |
| `pnpm dev`                  | Kontenery i migracje, potem API i web w trybie watch                       |
| `pnpm dev:reset`            | Usuwa lokalne dane i wolumeny, odtwarza usługi i migruje                   |
| `pnpm build`                | Buduje wszystkie pakiety (Turborepo)                                       |
| `pnpm typecheck`            | TypeScript bez emisji                                                      |
| `pnpm test`                 | Vitest: schematy i testy e2e API na prawdziwym Postgresie (wymaga Dockera) |
| `pnpm lint` / `pnpm format` | Biome: sprawdzenie / automatyczne poprawki                                 |
| `pnpm db:generate`          | Nowa migracja po zmianie `packages/db/src/schema.ts`                       |
| `pnpm db:migrate`           | Wykonuje migracje                                                          |
| `pnpm admin:create`         | Zakłada konto administratora z linii poleceń                               |
| `pnpm seed:dev`             | Dane przykładowe przez API                                                 |

## Jakość i testy

- **Testy e2e API** na prawdziwym PostgreSQL przez Testcontainers, w tym regresje bezpieczeństwa (`apps/api/test/security.test.ts`), scenariusze prawdziwego klienta MCP (`apps/api/test/mcp.test.ts`), czat, pętla narzędzi asystenta na zaślepce dostawcy i kontrakt OpenAPI aplikacji mobilnej.
- **iOS**: testy jednostkowe i migawkowe APKit, testy UI z audytem dostępności i testy end-to-end na serwerze zbudowanym z tego monorepo (`agents-project-ios/scripts/e2e.sh`).
- **Sprawdzenia przed commitem** lokalnie: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` (repozytorium nie ma CI, zob. ADR-021 w [docs/architektura.html](docs/architektura.html)).
- **Wydajność:** 25 równoległych agentów, p95 **45,6 ms** przy celu 200 ms, 0 błędów ([raport](docs/testy-obciazeniowe.md)).
- **Dostępność:** audyt axe-core każdego widoku w obu motywach, 0 naruszeń WCAG 2.1 A/AA; pełna obsługa z klawiatury. W aplikacji iOS Dynamic Type, etykiety VoiceOver i warianty wysokiego kontrastu.
- **Odtworzenie:** baza 1,4 GB z 2 mln zdarzeń odtwarza się z kopii w 21 s.

## Bezpieczeństwo

Aplikacja przeszła przegląd według **OWASP ASVS L2** ([wyniki](docs/bezpieczenstwo.md)). Najważniejsze mechanizmy:

- Hasła w Argon2id, obowiązkowe TOTP, step-up przy wrażliwych zmianach, ciasteczka sesji `HttpOnly`/`Secure`/`SameSite=Lax` przechowywane tylko jako skróty, blokada konta po nieudanych logowaniach.
- Klucze API, klucze aplikacji i klucze przekaźnika przechowywane tylko jako HMAC, z terminem ważności, listą IP i natychmiastowym odwołaniem.
- Sesje mobilne związane z kluczem w Secure Enclave przez DPoP, opcjonalny App Attest, przypięcie instancji po `instanceId`.
- CSP z nonce, ochrona CSRF przez nagłówek `Origin`, pliki tylko przez API po sprawdzeniu uprawnień, artefakty w piaskownicy bez dostępu do sesji i sieci.
- Webhooki tylko na publiczne adresy `https://` (ochrona przed SSRF i DNS rebinding); hasła SMTP i klucze dostawców LLM szyfrowane AES-256-GCM, nigdy nie zwracane przez API.
- Wbudowany asystent nigdy nie przekracza uprawnień osoby, dla której działa, i nie ma narzędzi administracyjnych.
- Pełny dziennik audytu każdej zmiany danych.

Podatności zgłaszaj prywatnie opiekunowi repozytorium, nie w publicznym zgłoszeniu.

## Współtworzenie

1. Gałąź od `main`.
2. Trzymaj się stosu i kolejności faz z `docs/`; odstępstwa zapisuj jako ADR w `docs/architektura.html`.
3. Przed commitem muszą przechodzić: `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`.
4. Po zmianie schematu bazy uruchom `pnpm db:generate`; nie edytuj ręcznie wygenerowanych migracji.
5. Wiadomość commita po polsku albo angielsku, w trybie rozkazującym, pierwsza linia do 72 znaków (np. `Dodaj zaproszenia użytkowników`).

Zasady kodu (uprawnienia w serwisach, zdarzenie w `events` w tej samej transakcji, walidacja przez `@ap/shared`, komunikaty dla użytkownika po polsku) opisuje [AGENTS.md](AGENTS.md).

---

<div align="center"><sub>Agents Project · by Jakub Wawak</sub></div>
