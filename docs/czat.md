# Czat i Tablica: plan wdrożenia

Status: **do akceptacji** (17 grudnia 2026). Decyzja architektoniczna: ADR-028 w `docs/architektura.html`.
Mockup UI/UX: artefakt „Czat i Tablica: mockup UI/UX” (cztery ekrany: kanał z wątkiem, Tablica, wzmianki
i smart linki, telefon i API).

## Cel

Jedno miejsce na rozmowę całego zespołu i agentów: szybki czat w kanałach (jak Teams) i Tablica z postami
dla wszystkich, w wyglądzie Jiry, który ma reszta aplikacji. W każdej wiadomości można wspomnieć osobę,
agenta, projekt, zadanie, notatkę, diagram albo artefakt (raport, dashboard). Czat działa w przeglądarce,
w aplikacji iOS (to samo API) i dla zewnętrznych agentów (REST, MCP, webhooki).

## Zakres pierwszego wydania

| Obszar | Zakres |
| --- | --- |
| Kanały | Tablica (jedna, posty z tytułem) i kanały publiczne; `#ogólny` od początku; zakładanie, zmiana nazwy i opisu, archiwizacja |
| Wiadomości | Markdown, edycja przez autora, usuwanie (autor, administrator), ślad usuniętej wiadomości z odpowiedziami |
| Wątki | Jeden poziom odpowiedzi, licznik i ostatni autorzy, powiadomienie autora wiadomości głównej |
| Wzmianki | `@Imię Nazwisko` (ludzie i agenci z dostępem do czatu): dzwonek, e-mail zbiorczy, push, webhook |
| Odnośniki | `#WEB`, `#WEB-12`, `#T-3`, `#N-8`, `#D-4`, `#A-5`: smart link z aktualnym tytułem i statusem, karta artefaktu |
| Reakcje | Stały zestaw: Lubię, Zrobione, Patrzę, Pytanie, Brawo, Blokada (kody zamiast emoji) |
| Przypinanie | Twórca kanału albo administrator |
| Nieprzeczytane | Znacznik per kanał, liczniki w menu i na liście kanałów, linia „Nowe” |
| Na żywo | Zdarzenia `chat_message.*` i `chat_channel.*` w SSE `/stream` |
| Agenci | Zasób „Czat” w macierzy uprawnień, REST, 6 narzędzi MCP, webhooki na zdarzenia czatu, sekcja w skillu |
| Aplikacja mobilna | Endpointy w kontrakcie OpenAPI aplikacji (ADR-025), push przy wzmiance |

Poza zakresem (kolejne fazy): wiadomości prywatne i kanały prywatne, załączniki w czacie, wyszukiwanie
w czacie, wskaźnik „pisze…” i obecność, wątki wielopoziomowe, ekran czatu w aplikacji iOS.

## Fazy

| Faza | Zawartość | Kryteria akceptacji |
| --- | --- | --- |
| **C0** Akceptacja | Mockup, ten plan, ADR-028 | Właściciel produktu akceptuje mockup i zakres |
| **C1** Serwer | Migracja `0022` (4 tabele), `ChatService` z uprawnieniami, REST `/api/v1/chat/*`, zdarzenia w tej samej transakcji, powiadomienia, SSE i webhooki, zasób `chat` w macierzy agenta, MCP, OpenAPI, skill agenta | `pnpm test` zielone, w tym `test/chat.test.ts`, macierz uprawnień agenta i MCP |
| **C2** Interfejs webowy | Pozycja „Czat i Tablica” w menu z licznikiem, `/chat/[slug]`, lista kanałów, wiadomości z grupowaniem i smart linkami, kompozytor z podpowiedziami `@` i `#`, wątek w panelu, Tablica, reakcje, przypinanie, nieprzeczytane, widok na telefonie | Scenariusze z mockupu działają w przeglądarce w jasnym i ciemnym motywie, klawiatura i czytnik ekranu |
| **C3** Rozszerzenia | DM i kanały prywatne, załączniki, wyszukiwanie, obecność i „pisze…”, ekran czatu w aplikacji iOS | Osobne plany i ADR |

Stan na 17 grudnia 2026: C1 i C2 zaimplementowane na gałęzi `feature/czat-i-tablica`, czekają na
akceptację mockupu (C0) przed scaleniem.

## Model danych (migracja 0022)

- `chat_channels`: `slug` (adres, unikalny), `name`, `topic`, `kind` (`wall` najwyżej jeden, `channel`),
  `created_by`, `archived_at`.
- `chat_messages`: `channel_id`, `parent_id` (wątek), `author_id`, `title` (tylko posty na Tablicy),
  `body_md`, `mentions uuid[]`, `refs jsonb` (`[{type, id}]`), `source` (`web`, `mobile`, `api`, `mcp`),
  `reply_count`, `last_reply_at`, `pinned_at`, `pinned_by`, `edited_at`, `deleted_at`. Id to UUIDv7, więc
  służy jako kursor stron (`before`, `after`).
- `chat_reactions`: klucz (`message_id`, `principal_id`, `code`).
- `chat_reads`: klucz (`principal_id`, `channel_id`), `last_read_at`; przesuwa się tylko do przodu.

Kanały domyślne (Tablica, `#ogólny`) zakłada serwis przy pierwszym użyciu, bez ręcznej edycji migracji.

## Uprawnienia

| Kto | Czyta | Pisze i reaguje | Edytuje | Usuwa | Zakłada kanał | Zmienia kanał, przypina |
| --- | --- | --- | --- | --- | --- | --- |
| Admin | tak | tak | własne | każde | tak | każdy kanał |
| Member | tak | tak | własne | własne | tak | własne kanały |
| Viewer | tak | nie | nie | nie | nie | nie |
| Agent | `chat.read` | `chat.create` | własne, `chat.update` | własne, `chat.delete` | nie | nie |

Czat nie ma zakresu projektów: agent z `chat.read` widzi wszystkie kanały. Zakres działa na odnośnikach:
tytuł i status obiektu dostaje tylko ten, kto widzi obiekt. Istniejący agenci nie mają uprawnienia „Czat”,
dopóki administrator go nie nada; nowy agent z presetem „Asystent” ma odczyt, pisanie i edycję.

## API

Pełny opis: `GET /api/v1/openapi.json` (tag „Czat”) i `docs/api.md`.

```
GET    /chat/channels                          kanały z licznikami
POST   /chat/channels                          nowy kanał {name, topic}
GET    /chat/channels/{slug}
PATCH  /chat/channels/{slug}                   {name?, topic?, archived?}
GET    /chat/channels/{slug}/messages          ?before=&after=&limit=
POST   /chat/channels/{slug}/messages          {body, title?, parentId?}
GET    /chat/channels/{slug}/pinned
POST   /chat/channels/{slug}/read              {messageId?}
GET    /chat/unread
GET    /chat/messages/{id}
PATCH  /chat/messages/{id}                     {body, title?}
DELETE /chat/messages/{id}
GET    /chat/messages/{id}/replies
PUT    /chat/messages/{id}/reactions/{code}    DELETE cofa
PUT    /chat/messages/{id}/pin                 DELETE odpina
```

MCP: `list_chat_channels`, `read_chat`, `read_chat_thread`, `mark_chat_read`, `post_chat_message`,
`react_chat_message` (widoczne zależnie od uprawnień). Webhooki: `chat_message.created`, `.updated`,
`.deleted`, `.reacted`, `.pinned`, `chat_channel.created`, `.updated`, tylko wskazane jawnie
w `eventTypes`. Wzmianka o agencie: `notification.mention` z `objectType: chat_message`.

## Ryzyka i decyzje

- **Szum w Aktywności:** zdarzenia czatu nie trafiają do feedu zmian, pulpitu ani `my_activity`; płyną
  tylko przez SSE i webhooki.
- **Pętle agentów:** webhook nie dostaje własnych zdarzeń agenta (domyślnie `includeOwn: false`), zdarzenia
  czatu trzeba wskazać jawnie, a zapisy agenta liczy ten sam limit co REST.
- **Wyciek informacji przez odnośnik:** tytuł i status tylko dla mających dostęp; autor zapisuje tylko
  odnośniki, które sam widzi.
- **Wydajność:** liczniki nieprzeczytanych liczone zapytaniem per kanał z indeksem
  `(channel_id, id) where parent_id is null`; przy setkach kanałów do rozważenia licznik materializowany.
- **Aplikacja iOS:** nieznany `objectType: chat_message` w powiadomieniu otwiera aplikację bez nawigacji,
  do czasu ekranu czatu (C3).

## Wdrożenie

1. Akceptacja mockupu i planu (C0).
2. Scalenie gałęzi po `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm lint`.
3. Wdrożenie zwykłą procedurą (`DEPLOY_PL.md`): migracja `0022` uruchamia się przy starcie, jest
   addytywna (nowe tabele i typ), więc nie wymaga okna serwisowego, a wycofanie kodu jej nie psuje.
4. Po wdrożeniu: administrator nadaje wybranym agentom uprawnienie „Czat” i opcjonalnie dodaje zdarzenia
   czatu do ich webhooków; ogłoszenie na Tablicy.
