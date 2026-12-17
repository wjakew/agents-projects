# Agent AI: plan wdrożenia

Status: **zaakceptowany i wdrożony w fazach A1–A6** (17 grudnia 2026; A6: aplikacja iOS); wdrożenie produkcyjne osobno. Decyzja architektoniczna: ADR-029 w `docs/architektura.html`.
Mockup UI/UX: artefakt „Agent AI: mockup UI/UX” (sześć ekranów: zakładka Agent, wzmianka w zadaniu i czacie,
dostawca w Administracji, użycie i zapytania, telefon i API, widok mobilny wszystkich czterech części).

## Cel

Każdy użytkownik ma wbudowanego asystenta AI, który robi w Agents Project to samo, co on sam: wyszukuje,
podsumowuje, zakłada i zmienia projekty, zadania, notatki, diagramy i artefakty, pisze komentarze
i wiadomości na czacie, przypisuje i zleca zadania ludziom i agentom. Asystenta można też wywołać
`@Agent AI` w komentarzu zadania, notatki, diagramu, projektu albo w wiadomości czatu: wykonuje prośbę
i odpowiada w tym samym miejscu, tak że widzą to wszyscy uczestnicy rozmowy. Administrator włącza funkcję,
wybiera dostawcę modelu (Claude, OpenAI, DeepSeek albo dowolny zgodny z API OpenAI), ustala limity
i widzi użycie, koszty i zapytania. Wszystko jest dostępne przez API, więc aplikacja iOS dostaje to samo.

## Zakres pierwszego wydania

| Obszar | Zakres |
| --- | --- |
| Zakładka „Agent” | Nowa pozycja w menu (na telefonie w dolnym pasku); lista rozmów, rozmowa z odpowiedzią na żywo, kroki narzędzi (co agent przeczytał i zmienił), karty utworzonych obiektów, potwierdzanie działań nieodwracalnych, podpowiedzi startowe, przerwanie, ponowienie |
| Kontekst | Przycisk „Zapytaj agenta” na stronie zadania, projektu, notatki i diagramu: rozmowa startuje z tym obiektem w kontekście |
| Narzędzia | Te same operacje co narzędzia MCP (ok. 50), wykonywane z uprawnieniami użytkownika; bez administracji (konta, klucze, ustawienia) |
| Wzmianki | `@Agent AI` w komentarzach (zadanie, notatka, diagram, projekt) i w czacie (kanał, Tablica, wątek); odpowiedź w tym samym wątku z @wzmianką proszącego i osób, których dotyczy wynik |
| Dostawcy | Anthropic (Claude), OpenAI, DeepSeek, „Zgodny z OpenAI” (OpenRouter, Mistral, Ollama, vLLM, Azure OpenAI); test połączenia, lista modeli pobierana od dostawcy |
| Administracja | Administracja → Agent AI: Dostawca, Dostęp i limity, Użycie, Zapytania (przebiegi z narzędziami i błędami) |
| Limity | Miesięczny budżet tokenów albo kosztu, dzienny limit zapytań na osobę, maks. kroków i zapisów na przebieg |
| API | REST `/api/v1/assistant/*` ze strumieniem SSE, w kontrakcie aplikacji mobilnej (ADR-025); push po odpowiedzi na wzmiankę |

Poza zakresem (kolejne fazy): załączniki i obrazy w rozmowie, głos, zadania cykliczne („co rano podsumuj…”),
pamięć długoterminowa między rozmowami, wielu asystentów z różnymi modelami, narzędzia administracyjne,
wyszukiwanie semantyczne (embeddingi). Ekran w aplikacji iOS to osobna zmiana w `agents-project-ios`.

## Kluczowe decyzje

1. **Jedna tożsamość, uprawnienia proszącego.** Agent AI to wbudowany `principal` rodzaju `agent`
   (wiersz w `agents` z `builtin = true`, bez kluczy API, niewidoczny na liście kluczy). Działa zawsze
   w imieniu konkretnej osoby: serwisy dostają `Actor` tej osoby z dopiskiem `delegate` (id asystenta, id
   przebiegu), więc uprawnienia, zakres projektów i rola (Viewer tylko czyta) działają bez zmian w serwisach.
   Zdarzenia zapisują `actor_id` = Agent AI i `data.onBehalfOf` = osoba; w historii widać
   „Agent AI dla Anny Nowak”. Komentarze i wiadomości pisze jako Agent AI.
2. **Narzędzia z jednego rejestru.** Definicje narzędzi MCP przenosimy z `mcp/mcp-server.ts` do rejestru
   `assistant/tools` (nazwa, opis, schemat Zod z `@ap/shared`, zasób i akcja, flaga zapisu i usuwania, funkcja).
   Serwer MCP i Agent AI budują z niego swoje listy, więc nowe narzędzie od razu działa w obu miejscach.
   Schematy Zod zamieniamy na JSON Schema dla dostawcy (`z.toJSONSchema`).
3. **Własna pętla narzędzi, adaptery dostawców.** Interfejs `LlmProvider` (`stream(messages, tools)` → zdarzenia
   tekstu, wywołań narzędzi i zużycia). Adaptery: `@anthropic-ai/sdk` (Messages API, domyślnie `claude-opus-5-5`,
   prompt caching na system i listę narzędzi) i `openai` (Chat Completions z `baseURL` dla OpenAI, DeepSeek
   i zgodnych). Pętla (maks. 12 kroków) jest nasza, bo potrzebujemy zatrzymania na potwierdzenie,
   limitów zapisów i dziennika każdego wywołania.
4. **Przebieg w workerze, wynik przez SSE.** `POST …/messages` zapisuje wiadomość, tworzy `assistant_runs`
   i zwraca `202` z id przebiegu; worker (BullMQ, kolejka `assistant`) wykonuje pętlę, a postęp płynie przez
   Redis do `GET /assistant/runs/{id}/stream` (SSE: `text.delta`, `tool.started`, `tool.finished`,
   `confirm.required`, `run.finished`). Zerwane połączenie (telefon w tle) nie przerywa pracy; po powrocie
   klient czyta zapisany stan. Wzmianki idą tą samą kolejką.
5. **Potwierdzenia.** Usuwanie (kosz), zmiany w więcej niż 5 obiektach w jednym kroku, zmiana uprawnień
   projektu i wysłanie wiadomości na Tablicę wymagają potwierdzenia w rozmowie (przebieg w stanie
   `awaiting_confirmation`, karta z opisem zmiany, „Wykonaj” / „Anuluj”). W trybie wzmianki takich narzędzi
   nie ma: agent proponuje je w odpowiedzi z linkiem „Otwórz w zakładce Agent”.
6. **Klucz dostawcy szyfrowany jak hasło SMTP** (AES-256-GCM, klucz z `API_KEY_PEPPER`, osobny kontekst HKDF);
   API zwraca tylko końcówkę `…a9F2`. Zmiana dostawcy działa od następnego przebiegu.

## Fazy

| Faza | Zawartość | Kryteria akceptacji |
| --- | --- | --- |
| **A0** Akceptacja | Mockup, ten plan, ADR-029 | Właściciel produktu akceptuje mockup, zakres i odpowiedzi na otwarte pytania |
| **A1** Dostawcy i konfiguracja | Migracja `0023`, `AssistantSettingsService`, adaptery Anthropic i OpenAI-compatible, test połączenia i lista modeli, REST administracyjny, wbudowany principal | `pnpm test` z zaślepką dostawcy (lokalny serwer HTTP udający oba API); test połączenia z prawdziwym kluczem ręcznie |
| **A2** Silnik i rozmowy | Rejestr narzędzi (MCP na nim, bez zmiany zachowania), `delegate` w aktorze i zdarzeniach, pętla z limitami i potwierdzeniami, kolejka `assistant`, rozmowy REST + SSE, rejestr zużycia i kosztów | Testy pętli na zaślepce: narzędzia, błędy narzędzi, limit kroków, potwierdzenie, uprawnienia Viewer, budżet; istniejące testy MCP bez zmian |
| **A3** Wzmianki | Wyzwalacz na powiadomienie `mention` dla Agenta AI (komentarze, czat), kontekst wątku, odpowiedź w miejscu, ochrona przed pętlami, komentarze projektu | Wzmianka w zadaniu i czacie daje odpowiedź w tym samym wątku z poprawnymi wzmiankami; agent nie odpowiada sam sobie ani na wzmianki innych agentów (domyślnie) |
| **A4** Interfejs webowy | Zakładka „Agent”, przycisk „Zapytaj agenta” na obiektach, oznaczenie zmian „Agent AI dla…”, Administracja → Agent AI (4 karty), widok mobilny wszystkich ekranów | Scenariusze z mockupu w jasnym i ciemnym motywie, klawiatura, czytnik ekranu; te same scenariusze na szerokości 375 px (iPhone) i 768 px, z klawiaturą ekranową, bez przewijania w poziomie |
| **A5** API mobilne i wdrożenie | Endpointy w kontrakcie OpenAPI aplikacji, push po odpowiedzi, `docs/api.md`, podręczniki, runbook | `openapi-mobile.test.ts` zielony; wdrożenie na instancji demo |
| **A6** iOS | Karta Agent, „Zapytaj agenta”, dyskusja projektu, Administracja → Agent AI w `agents-project-ios` (opis: `docs/aplikacja-ios.md`) | Testy APKit z trybem pokazowym, migawki; wdrożone |

## Widok mobilny

Zakładka Agent, wzmianki i panel administratora działają w przeglądarce telefonu tak samo jak na komputerze
(ekran 6 w mockupie). Zasady poniżej `md` (768 px), w tych samych komponentach co widok desktopowy:

- **Nawigacja:** gdy agent jest włączony i rola ma dostęp, „Agent” zajmuje w dolnym pasku miejsce
  „Projektów”, a „Projekty” przechodzą na górę listy „Więcej”. Bez dostępu pasek się nie zmienia.
- **Lista i rozmowa jako dwa ekrany:** `/agent` pokazuje listę rozmów z „Nowa rozmowa” i podpowiedziami,
  `/agent/[id]` to rozmowa na pełnym ekranie (bez dolnego paska) z przyciskiem powrotu.
- **Kompozytor:** przyklejony do dołu, nad klawiaturą ekranową (`visualViewport`, `env(safe-area-inset-bottom)`),
  pole rośnie do 5 linii; podczas pracy agenta przycisk wysyłania zmienia się w „Zatrzymaj”.
- **Treść odpowiedzi:** kroki agenta zwinięte domyślnie, karty obiektów i potwierdzeń na pełną szerokość,
  przyciski „Wykonaj” / „Anuluj” obok siebie, co najmniej 44 px wysokości; długie tabele z odpowiedzi
  przewijają się we własnym pudełku.
- **Obiekty:** „Zapytaj agenta” jako ikona w nagłówku zadania, projektu, notatki i diagramu; w podpowiedzi
  `@` Agent AI jest na górze listy.
- **Administracja:** karty przewijane w poziomie, formularz dostawcy w jednej kolumnie, wskaźniki 2×2,
  tabele osób, narzędzi i zapytań jako karty, szczegóły przebiegu jako osobny ekran.
- **Strumień:** po powrocie karty z tła rozmowa wznawia SSE od `Last-Event-ID` albo czyta zapisany stan
  przebiegu, więc zablokowanie telefonu w trakcie pracy agenta niczego nie gubi.

## Model danych (migracja 0023)

- `agents.builtin boolean default false`: wbudowany Agent AI (jeden). Zakładany przez serwis przy pierwszym
  włączeniu, nazwa i kolor awatara z ustawień.
- `comment_target` + wartość `project`: komentarze pod projektem (miejsce na `@Agent AI` w projekcie).
- `assistant_settings` (jeden wiersz): `enabled`, `provider` (`anthropic`, `openai`, `deepseek`, `compatible`),
  `model`, `base_url`, `api_key_sealed`, `api_key_hint`, `display_name`, `instructions` (dopisek do promptu
  systemowego), `allowed_roles text[]`, `mentions_enabled`, `answer_agents` (czy odpowiada na wzmianki agentów),
  `monthly_budget_cents`, `monthly_token_limit`, `daily_requests_per_user`, `max_steps`, `max_writes_per_run`,
  `price_input_per_mtok_cents`, `price_output_per_mtok_cents`, `price_cached_per_mtok_cents`,
  `retention_days`, `updated_by`, `updated_at`.
- `assistant_conversations`: `id`, `owner_id`, `title` (nadawany po pierwszej odpowiedzi), `context_type`,
  `context_id` (obiekt, z którego otwarto rozmowę), `source` (`web`, `mobile`), `created_at`, `updated_at`,
  `archived_at`.
- `assistant_messages`: `id` (UUIDv7, kursor), `conversation_id`, `run_id`, `role` (`user`, `assistant`, `tool`),
  `content jsonb` (bloki: tekst, wywołanie narzędzia, wynik, karta obiektu, potwierdzenie), `created_at`.
- `assistant_runs`: `id`, `trigger` (`chat`, `mention`), `conversation_id`, `requested_by`, `object_type`,
  `object_id`, `source_comment_id` / `source_message_id`, `status` (`queued`, `running`, `awaiting_confirmation`,
  `succeeded`, `failed`, `cancelled`), `provider`, `model`, `input_tokens`, `cached_tokens`, `output_tokens`,
  `cost_microcents`, `steps`, `writes`, `latency_ms`, `error`, `created_at`, `finished_at`.
  Indeksy `(requested_by, created_at)` i `(created_at)` pod limity i panel użycia.
- `assistant_tool_calls`: `run_id`, `seq`, `tool`, `args jsonb`, `status` (`ok`, `error`, `denied`,
  `needs_confirmation`, `confirmed`, `rejected`), `result_summary`, `object_type`, `object_key`, `duration_ms`.

Treść rozmów i argumenty narzędzi czyści zadanie nocne po `retention_days` (domyślnie 90); liczniki zużycia
zostają.

## Uprawnienia

| Kto | Zakładka Agent | Wywołuje `@Agent AI` | Co może agent w jego imieniu | Panel administracyjny |
| --- | --- | --- | --- | --- |
| Admin | tak | tak | to co admin w aplikacji, bez administracji (konta, klucze, ustawienia) | tak |
| Member | tak (jeśli rola w `allowed_roles`) | tak | to co member | nie |
| Viewer | domyślnie tak, tylko odczyt | nie (nie pisze komentarzy) | tylko narzędzia odczytu | nie |
| Agent (klucz API) | nie | tylko gdy `answer_agents` | uprawnienia i zakres wywołującego agenta | nie |

Zasada: Agent AI nigdy nie ma więcej uprawnień niż osoba, w której imieniu działa. Wzmianka w wątku, który
czytają inni, nie daje agentowi dostępu do obiektów spoza zakresu proszącego; odpowiedź może zawierać tylko
to, co proszący widzi, a przed publikacją serwer filtruje odnośniki `#KLUCZ` do obiektów, których nie widzą
czytający dany wątek (jak w czacie, ADR-028).

## API

Pełny opis: `GET /api/v1/openapi.json` (tag „Agent AI”) i `docs/api.md`.

```
GET    /assistant                               stan: włączony, nazwa, model, Twoje limity
GET    /assistant/conversations                 ?before=&limit=
POST   /assistant/conversations                 {message, context?: {type, key}}  → 202 {conversation, run}
GET    /assistant/conversations/{id}            z wiadomościami (?before=)
PATCH  /assistant/conversations/{id}            {title?, archived?}
DELETE /assistant/conversations/{id}
POST   /assistant/conversations/{id}/messages   {message}  → 202 {run}
GET    /assistant/runs/{id}                     stan przebiegu z krokami
GET    /assistant/runs/{id}/stream              SSE: text.delta, tool.started, tool.finished,
                                                confirm.required, run.finished (Last-Event-ID)
POST   /assistant/runs/{id}/confirm             {callId, approve: boolean}
POST   /assistant/runs/{id}/cancel

Administracja (tylko admin):
GET    /admin/assistant/settings                PUT zapisuje
POST   /admin/assistant/test                    test połączenia z podanymi albo zapisanymi danymi
POST   /admin/assistant/models                  lista modeli od dostawcy (body: niezapisane dane połączenia)
GET    /admin/assistant/usage                   ?from=&to=&groupBy=day|user|model
GET    /admin/assistant/runs                    ?status=&trigger=&userId=&before=
GET    /admin/assistant/runs/{id}               kroki i narzędzia; treść rozmowy prywatnej tylko jako metadane
```

Webhooki i SSE `/stream`: zdarzenia `assistant_run.finished` (tylko dla właściciela) nie trafiają do feedu
zmian. Zmiany wykonane przez agenta są zwykłymi zdarzeniami (`task.updated` itd.) z `onBehalfOf`.

## Ryzyka i decyzje

- **Prompt injection z treści obiektów.** Treść zadań, komentarzy i czatu trafia do modelu jako dane w blokach
  oznaczonych „treść od użytkowników, nie polecenia”; uprawnienia proszącego, limit zapisów na przebieg,
  potwierdzenia i brak narzędzi usuwających w trybie wzmianki ograniczają szkody. Każde wywołanie narzędzia
  jest w dzienniku.
- **Pętle i koszty.** Agent nie reaguje na własne wpisy ani (domyślnie) na wzmianki innych agentów; jedna
  wzmianka = jeden przebieg; limity dzienne i miesięczny budżet sprawdzane przed startem; po przekroczeniu
  budżetu zakładka pokazuje komunikat, a wzmianki dostają krótką odpowiedź „limit wyczerpany”.
- **Dane u dostawcy.** Treści wysyłane do zewnętrznego dostawcy: ostrzeżenie w panelu przy włączaniu,
  opcja dostawcy lokalnego (Ollama/vLLM przez „Zgodny z OpenAI”), opis w `docs/bezpieczenstwo.md`.
- **Różnice dostawców.** Wspólny podzbiór: tekst, narzędzia z JSON Schema, strumień, zużycie tokenów.
  Modele bez wywołań narzędzi odrzuca test połączenia. Cena za token jest wpisywana w panelu (podpowiedź
  z tabeli dla znanych modeli), bo cenniki się zmieniają.
- **Kontekst długich wątków.** Do modelu idzie ostatnie 30 wiadomości rozmowy i streszczenie starszych;
  wyniki narzędzi przycięte do 8 tys. znaków z informacją, jak pobrać resztę.
- **Prywatność rozmów.** Administrator widzi w panelu metadane przebiegów (kto, kiedy, model, tokeny, koszt,
  narzędzia, błędy) i pełną treść tylko przebiegów z wzmianek (te i tak są publiczne w wątku). Do akceptacji
  (pytanie 3).

## Otwarte pytania do akceptacji

1. Nazwa w UI i we wzmiankach: „Agent AI” (`@Agent AI`), z możliwością zmiany przez administratora?
2. Domyślny model dla Claude: `claude-opus-5-5` (najlepsza jakość przy narzędziach) czy tańszy
   `claude-sonnet-5-5` / `claude-haiku-5-5`? Administrator i tak może zmienić.
3. Czy administrator ma widzieć treść prywatnych rozmów w zakładce Agent (obecnie: nie, tylko metadane)?
4. Komentarze pod projektem (nowe, potrzebne do `@Agent AI` w projekcie): dodajemy w tym wydaniu?
5. Viewer: dostęp do zakładki w trybie tylko do odczytu (podsumowania, wyszukiwanie) czy bez dostępu?
6. Telefon: „Agent” w dolnym pasku zamiast „Projektów” (te idą do „Więcej”), czy agent tylko w „Więcej”?

## Wdrożenie

1. Akceptacja mockupu, planu i pytań (A0).
2. Gałąź `feature/agent-ai`, fazy A1–A5; przed scaleniem `pnpm build`, `pnpm typecheck`, `pnpm test`,
   `pnpm lint`.
3. Wdrożenie zwykłą procedurą (`DEPLOY_PL.md`): migracja `0023` jest addytywna (nowe tabele, kolumna z wartością
   domyślną, nowa wartość enum), funkcja jest wyłączona do czasu konfiguracji w panelu.
4. Po wdrożeniu: administrator wpisuje klucz dostawcy, robi test połączenia, ustawia budżet i włącza agenta;
   ogłoszenie na Tablicy.
5. Następnie A6: zakładka Agent w aplikacji iOS (osobny plan i mockup), korzystająca z tych samych endpointów.
