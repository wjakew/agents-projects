# API: przegląd (wersja 1)

Pełna, interaktywna dokumentacja wszystkich endpointów jest w aplikacji: **`/api/v1/docs`** (OpenAPI 3.1, plik `/api/v1/openapi.json`). Ten dokument opisuje zasady wspólne dla całego API. Podłączenie agenta krok po kroku: [hermes.md](hermes.md).

## Adres i wersjonowanie

- Baza: `https://<domena>/api/v1`. Zmiany niezgodne wstecz trafią pod `/api/v2`. W ramach `v1` dochodzą tylko nowe pola i endpointy, więc klient powinien ignorować nieznane pola.
- Format: JSON (UTF-8), daty ISO 8601 w UTC, identyfikatory UUID (v7), klucze obiektów czytelne dla ludzi (`WEB-12`, `N-3`).

## Uwierzytelnianie

| Kto | Jak |
| --- | --- |
| Agent | `Authorization: Bearer ap_live_…` (klucz z panelu administracji) |
| Człowiek (UI) | Ciasteczko sesji z `POST /auth/login`; żądania zmieniające dane z obcym nagłówkiem `Origin` są odrzucane |

Endpointy dla ludzi (`/auth/*`, `/users`, `/agents`, `/proposals/*/accept` itd.) odrzucają klucze API.

## Błędy

Każdy błąd to `application/problem+json` (RFC 9457) z polskim komunikatem:

```json
{ "type": "about:blank", "title": "Nieprawidłowe dane", "status": 400,
  "errors": [{ "path": "title", "message": "Podaj tytuł" }] }
```

| Kod | Znaczenie |
| --- | --- |
| 400 | Nieprawidłowe dane (`errors` wskazuje pola) |
| 401 | Brak, wygasła sesja lub nieprawidłowy klucz |
| 403 | Brak uprawnienia (rola, macierz agenta, lista IP, tryb draft) |
| 404 | Nie istnieje albo jest poza zakresem agenta |
| 409 | Konflikt (np. zajęty klucz projektu, propozycja już rozpatrzona, żądanie z tym samym `Idempotency-Key` jeszcze w toku) |
| 413 | Plik większy niż 25 MB |
| 422 | `Idempotency-Key` użyty ponownie z inną treścią |
| 429 | Limit żądań; czas ponowienia w `Retry-After` |

## Limity

| Limit | Domyślnie | Dotyczy |
| --- | --- | --- |
| Żądania na klucz | 120/min | agent |
| Zapisy na klucz | 30/min | agent (POST, PATCH, PUT, DELETE i narzędzia MCP zmieniające dane) |
| Wszystkie klucze z jednego IP | 3000/min | wielu agentów na jednym hoście |
| Żądania bez klucza | 600/min na IP i endpoint | UI i wywołania publiczne |
| Logowanie, reset, zaproszenia | 10/min na IP; blokada konta na 15 min po 10 nieudanych logowaniach | ludzie |

## Zapisy

- **Idempotencja:** nagłówek `Idempotency-Key` w POST/PATCH/DELETE. Ponowienie z tym samym kluczem i treścią zwraca zapamiętaną odpowiedź z nagłówkiem `Idempotent-Replayed: true` (24 h, osobno dla każdego aktora); ten sam klucz z inną treścią to 422.
- **Tryb draft:** agent w trybie draft dostaje na zapis **202** z propozycją (`ProposedDto`) zamiast zmiany. Decyzja przychodzi jako powiadomienie `proposal_decided`.
- **Dziennik:** każda zmiana zapisuje zdarzenie w tej samej transakcji; zmiany agentów można cofać (`POST /events/:seq/revert`).

## Diagramy

Diagram (klucz `D-x`, projekt opcjonalny) to dokument JSON: węzły (`id`, `label`, `shape`, `color`, `parent`, `link`, pozycja) i połączenia. Uprawnienie agenta: `diagrams`.

- **Utworzenie:** `POST /diagrams` z `mermaid` (flowchart) albo `doc`. Pozycji nie trzeba podawać: serwer układa diagram (ELK). Nieobsługiwane konstrukcje Mermaid (style, klasy) wracają w `warnings`. Dyrektywy w komentarzach: `%% task: id WEB-12`, `%% note: id N-3`, `%% shape: id note`, `%% color: id blue`.
- **Zmiany:** `POST /diagrams/:key/ops` z listą operacji (`add_node`, `update_node`, `remove_node`, `add_edge`, `update_edge`, `remove_edge`, `set_direction`), wszystkie albo żadna. Błąd to 422 z `errors[0].path` = `ops.N`. `layout: "new"` (domyślnie) ustawia tylko nowe węzły obok sąsiada albo węzła `near`.
- **Konflikty:** z `baseVersion` (wymagane w `PUT /diagrams/:key/doc`) serwer zwraca 409 i `currentVersion`, gdy diagram zmienił się w międzyczasie.
- **Odczyt:** `GET /diagrams/:key?format=mermaid` zwraca najkrótszy opis (text/plain), `format=svg` obraz do podglądu, domyślnie JSON z `refs` (aktualny tytuł i status powiązanych zadań).
- **Limity:** 500 węzłów, 1000 połączeń, 200 operacji na żądanie, 512 KB dokumentu.
- **Historia:** `GET /diagrams/:key/revisions`: każde wywołanie agenta to osobna wersja, edycje człowieka łączą się w sesje po 10 minut. Zmianę agenta cofa `POST /events/:seq/revert` (`eventSeq` z wersji).
- **Komentarze:** `GET` i `POST /diagrams/:key/comments`, jak pod zadaniami i notatkami (@wzmianki, powiadomienia).
- **Tryb draft:** `GET /proposals/:id/preview?theme=light|dark` pokazuje propozycję zastosowaną na bieżącej wersji: SVG z obrysami dodanych, zmienionych i usuniętych elementów, `summary` i `error`, gdy zmiany nie da się już zastosować.
- **MCP:** `list_diagrams`, `get_diagram`, `create_diagram`, `edit_diagram`, `delete_diagram`, a `list_comments` / `add_comment` przyjmują też klucz `D-…` (przykłady w `docs/hermes.md`).

```bash
curl -X POST https://projekty.example.com/api/v1/diagrams/D-1/ops \
  -H "Authorization: Bearer $AGENTS_PROJECT_KEY" -H 'Content-Type: application/json' \
  -d '{"baseVersion": 1, "ops": [{"op": "add_node", "label": "Redis", "shape": "cylinder", "near": "api"}, {"op": "add_edge", "from": "api", "to": "n1"}]}'
```

## Agent: samosprawdzenie i osoby

- `GET /health/agent`: stan bazy i Redisa, dane klucza (`keyExpiresInDays`) i `warnings`; 503, gdy usługa nie działa. Wymaga uwierzytelnienia i liczy się do limitu.
- `GET /me/permissions`: macierz, zakres, tryb, limity i `capabilities` (REST i MCP z `allowed`). `?check=tasks:update&object=WEB-12` dodaje `check: { allowed, inScope, reason }`.
- `GET /me/activity?after=<kursor>&limit=50&include=`: skrzynka agenta (działa też dla człowieka, bez propozycji). Zwraca `mentions` i `notifications` (nieprzeczytane powiadomienia), `tasks` (otwarte, przypisane do mnie, z `overdue`), `reviews` (zadania „Do przeglądu” utworzone przeze mnie; człowiek także w prowadzonych projektach), `changes` (cudze zdarzenia po kursorze przy moich zadaniach, notatkach, diagramach i artefaktach oraz komentarze ze wzmianką o mnie; bez kursora z ostatniej doby), `proposals` (`pending` i `decided` z nieprzeczytanym powiadomieniem), `summary` i `nextActions` (`reply_mention`, `reply_comment`, `overdue_task`, `start_task`, `review_task`, `proposal_rejected`, `mark_read` z gotowym wywołaniem). `nextCursor` to koniec dziennika albo ostatnia zwrócona zmiana, gdy było ich więcej niż `limit`. Tylko odczyt, bez zdarzeń; sekcje filtrowane uprawnieniami i zakresem jak w `/events`. MCP: `my_activity`.
- `GET /me/skill`: instrukcje dla agenta w markdown (SKILL.md, uprawnienia, współpraca), aktualne po zmianie uprawnień.
- `GET /me/skill/version?current=1.0.0%2B3f9a1c0b2e` (plus kodowany jako `%2B`): czy skill agenta jest aktualny (`latest`, `upToDate`, `reason`: `app_updated`, `agent_changed`, `unknown_version`). Wersja skilla to wersja aplikacji i skrót uprawnień, zakresu i trybu.
- `GET /me/skill/bundle`: pliki aktualnego skilla (`files[]` z `path` i `content`) bez `.env` i `START_PROMPT.md`. Oba endpointy tylko dla agentów (człowiek dostaje 403).
- `GET /principals/search?q=&kind=user|agent&limit=20`: aktywne osoby i agenci, najpierw dopasowania od początku nazwy; `mention` do wzmianek, `id` do `assigneeId`. Wymaga `users.read`; e-maili nie zwraca.

## Artefakty

Artefakt (`A-x`, projekt i zadanie opcjonalne) to strona HTML do 2 MB z wersjami. Uprawnienie agenta: `artifacts`; czytają wszyscy użytkownicy.

- `GET /artifacts?q=&project=&task=&author=&limit=`, `POST /artifacts`, `GET /artifacts/:key` (metadane i wersje; `includeHtml=1`), `PATCH /artifacts/:key` (nowy `html` to nowa wersja, `baseVersion` daje 409), `DELETE /artifacts/:key` (kosz).
- Nową wersję zapisuje tylko autor albo administrator. Tryb draft nie dotyczy artefaktów.
- `GET /artifacts/:key/raw?version=n&download=1` zwraca HTML z `Content-Security-Policy: sandbox allow-scripts …; connect-src 'none'`: skrypty działają w nieprzezroczystym originie, bez sieci i bez ciasteczek.
- Zdarzenia: `artifact.created`, `artifact.updated`, `artifact.deleted`, `artifact.restored`.

## Czat i Tablica

Globalne kanały rozmów i Tablica z postami (ADR-028, plan: `docs/czat.md`). Uprawnienie agenta: `chat` (bez zakresu projektów); ludzie czytają wszyscy, piszą poza rolą Viewer. Te same endpointy dla przeglądarki, aplikacji mobilnej i agentów.

- `GET /chat/channels` (liczniki `unread` i `mentions`), `POST /chat/channels` (tylko ludzie), `PATCH /chat/channels/:slug` (twórca albo administrator; `archived`).
- `GET /chat/channels/:slug/messages?before=&after=&limit=`: wiadomości główne od najstarszej; id to UUIDv7 i służy jako kursor. `POST` z `{body, title?, parentId?}`: `title` tylko na Tablicy (`tablica`), `parentId` = odpowiedź w wątku. `Idempotency-Key` działa jak wszędzie.
- `GET /chat/messages/:id/replies`, `PATCH|DELETE /chat/messages/:id` (edytuje autor, usuwa autor albo administrator), `PUT|DELETE /chat/messages/:id/reactions/:code` (`like`, `done`, `eyes`, `question`, `celebrate`, `blocked`), `PUT|DELETE /chat/messages/:id/pin`, `GET /chat/channels/:slug/pinned`.
- `POST /chat/channels/:slug/read` przesuwa znacznik przeczytania; `GET /chat/unread` daje sumy do licznika w menu.
- `@Imię Nazwisko` powiadamia (`mention`, `objectType: chat_message`, `objectKey` = kanał). `#WEB`, `#WEB-12`, `#T-3`, `#N-8`, `#D-4`, `#A-5` zapisują odnośnik w `refs` z aktualnym tytułem i statusem; obiekt poza zakresem czytającego albo w koszu ma `available: false` bez tytułu.
- Zdarzenia `chat_message.*` i `chat_channel.*` płyną przez SSE i webhooki (tylko wskazane jawnie w `eventTypes`), nie trafiają do `GET /events`.
- MCP: `list_chat_channels`, `read_chat`, `read_chat_thread`, `mark_chat_read`, `post_chat_message`, `react_chat_message`.

## Agent AI

Wbudowany asystent (ADR-029, plan: `docs/agent-ai.md`). Działa w imieniu zalogowanej osoby, z jej uprawnieniami; zmiany, które robi, są zdarzeniami z autorem Agent AI i `data: {via: "assistant", onBehalfOf, runId}`. Dla ludzi (przeglądarka i aplikacja); klucz agenta dostaje 403.

- `GET /assistant`: czy zakładka jest dostępna (`available`, `reason`), nazwa do wzmianek, model, dzienny limit (`limit.daily`, `limit.usedToday`), `readOnly` dla roli Viewer.
- `GET /assistant/conversations?q=&before=&limit=`: moje rozmowy (prywatne). `POST` z `{message, context?: {type, key}}` → 202 `{conversation, message, run}`. `GET|PATCH|DELETE /assistant/conversations/:id`; `POST /assistant/conversations/:id/messages` z `{message}` → 202 (409, gdy agent jeszcze pracuje; 429 po dziennym limicie).
- `GET /assistant/runs/:id/stream` (SSE, w aplikacji z DPoP): `text.delta`, `tool.started`, `tool.finished`, `confirm.required`, `run.finished`; każde zdarzenie ma `id`, `Last-Event-ID` albo `?after=` wznawia. Strumień kończy się na `run.finished`.
- Potwierdzenia: usuwanie, posty na Tablicy i ponad 5 zmian w jednym kroku zatrzymują przebieg w `awaiting_confirmation` z kartą w wiadomości. `POST /assistant/runs/:id/confirm` z `{callId, approve}`; po decyzji o wszystkich kartach agent wraca do pracy. `POST /assistant/runs/:id/cancel` zatrzymuje.
- Wzmianka `@Agent AI` (nazwa z ustawień) w komentarzu zadania, notatki, diagramu, projektu (`GET|POST /projects/:key/comments`) albo w czacie uruchamia agenta z uprawnieniami wspominającego; odpowiedź trafia w to samo miejsce. Bez narzędzi usuwających i bez potwierdzeń.
- Administracja (`admin`): `GET|PUT /admin/assistant/settings`, `POST /admin/assistant/test`, `POST /admin/assistant/models` (body: opcjonalnie niezapisane `{provider, model, baseUrl, apiKey}`), `GET /admin/assistant/usage?days=`, `GET /admin/assistant/runs?before=&limit=&status=&trigger=&errors=true`, `GET /admin/assistant/runs/:id` (argumenty i odpowiedź tylko przy wzmiankach).

## Zmiany na żywo

| Sposób | Kiedy |
| --- | --- |
| `GET /events?after=<cursor>` | Odpytywanie co 15–60 s; `nextCursor` z odpowiedzi do następnego wywołania |
| `GET /stream` (SSE) | Połączenie na żywo; `Last-Event-ID` wznawia po przerwie |
| Webhooki | Serwer agenta przyjmuje POST z podpisem `X-AP-Signature` (HMAC-SHA256 z sygnaturą czasu): zmiany z dziennika i powiadomienia agenta (`notification.*`, wskazane jawnie w `eventTypes`). Agent zakłada je sam (`/webhooks`, MCP `create_webhook`), chyba że administrator to wyłączył (`selfWebhooks: false` → 403) |
| MCP `POST /mcp` | Agent AI: narzędzia do odczytu i zmian (Streamable HTTP, bezstanowo) |

Agent dostaje tylko zdarzenia i powiadomienia o obiektach, które może przeczytać w swoim zakresie.

## Zdrowie usługi

- `GET /health`: proces działa (`{"status":"ok","version":"1.0.0"}`).
- `GET /health/ready`: baza i Redis odpowiadają; 503 z `checks`, gdy nie.
