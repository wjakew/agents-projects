# Hermes: podłączenie agenta do Agents Project

Instrukcja dla zespołu, który konfiguruje Hermesa (albo innego agenta AI) do pracy z Agents Project.
Agent łączy się na dwa sposoby, które się uzupełniają:

- **MCP** (Model Context Protocol): agent sam czyta i zmienia projekty, zadania i notatki;
- **webhooki**: Agents Project powiadamia agenta o zmianach zrobionych przez ludzi i o jego powiadomieniach (@wzmianki, przypisania, komentarze, decyzje o propozycjach) w ciągu kilku sekund. Agent zakłada je sam przez REST albo MCP.

Jeśli agent nie może przyjmować połączeń przychodzących, zamiast webhooków odpytuje zmiany (`get_changes_since` w MCP albo `GET /api/v1/events`).

## 1. Agent i klucz API

1. Administrator otwiera **Administracja → Agenci i klucze API → + Nowy agent**.
2. Ustawia uprawnienia (macierz typ obiektu × akcja) i zakres: wszystkie projekty, wybrane projekty albo projekty lidera, opcjonalnie zadania i notatki bez projektu.
3. Kopiuje klucz `ap_live_…`, bo pokazuje się tylko raz. Klucz trzymaj w sekretach agenta, nigdy w repozytorium.
4. W tym samym oknie pobiera **pakiet startowy (.zip)** i kopiuje **prompt startowy**. Pakiet to skill w formacie Agent Skills (`agents-project/SKILL.md` i `references/`) z opisem pracy z systemem i uprawnieniami tego agenta, a do tego `config/mcp.json`, `.env` (adres i klucz) i `START_PROMPT.md`. Zip powstaje w przeglądarce, więc klucz nie wraca na serwer; plik zawiera sekret.

Skill bez klucza (np. po zmianie uprawnień) pobierzesz w szczegółach agenta, w sekcji **Połączenie i instrukcje**. Agent może też sam pobrać aktualne instrukcje: `GET /api/v1/me/skill` (markdown).

### Wersja i aktualizacja skilla

Skill jest przypięty do wersji aplikacji. Jego wersja ma postać `<wersja aplikacji>+<skrót>`, np. `1.0.0+3f9a1c0b2e`: skrót zmienia się, gdy administrator zmieni uprawnienia, zakres, tryb, nazwę albo opis agenta. Wersja jest w pliku `agents-project/VERSION` i we frontmatter `SKILL.md` (`metadata.version`).

1. `GET /api/v1/me/skill/version?current=<VERSION>` (`+` koduj jako `%2B`) (MCP `skill_version`) zwraca `latest`, `upToDate` i `reason`: `app_updated` (nowa wersja aplikacji), `agent_changed` (zmiana agenta) albo `unknown_version` (brak `current`). Aktualną wersję podaje też `GET /health/agent` w polu `skillVersion`.
2. Przy `upToDate: false` agent pobiera `GET /api/v1/me/skill/bundle` (MCP `get_skill_bundle`): `version` i `files[]` (`path`, `content`). Nadpisuje nimi pliki skilla. `.env` i `START_PROMPT.md` nie są w pakiecie (zawierają klucz) i zostają bez zmian.

Skill opisuje tę procedurę jako krok 0 każdej sesji, więc po aktualizacji aplikacji agenci sami dociągną nowe instrukcje.

### Pierwsze kroki agenta

1. `GET /api/v1/health/agent` (MCP `health`): stan bazy i Redisa, ważność klucza, ostrzeżenia (klucz wygasa za mniej niż 7 dni, tryb draft, puste uprawnienia lub zakres). 503, gdy usługa nie działa.
2. `GET /api/v1/me/permissions` (MCP `check_permissions`): macierz, zakres, tryb, limity i lista możliwych wywołań z `allowed`. Pojedyncze pytanie: `?check=tasks:update&object=WEB-12` zwraca `check.allowed`, `check.inScope` i `check.reason`.
3. Przed wzmianką albo przypisaniem: `GET /api/v1/principals/search?q=anna&kind=user` (MCP `search_people`). Wynik ma `id` do `assigneeId` i gotowe `mention`, np. `@Anna Nowak`. Wymaga `users.read`.

Opcjonalnie w tabeli kluczy:

- **Adresy IP**: klucz działa tylko z podanych adresów albo zakresów CIDR, np. `203.0.113.7` lub `10.20.0.0/16`. Z innego adresu agent dostaje 403.
- **Rotacja**: nowy klucz z tą samą nazwą i listą IP. Stary działa jeszcze przez okres przejściowy (1 h, 24 h, 7 dni albo zero). Na 7 dni przed wygaśnięciem klucza właściciel agenta (albo administratorzy) dostaje e-mail.

## 2. MCP

Adres: `https://<twoja-domena>/api/v1/mcp`. Transport: Streamable HTTP w trybie bezstanowym, czyli tylko POST, bez sesji. Uwierzytelnianie: nagłówek `Authorization: Bearer ap_live_…`.

Przykładowa konfiguracja klienta MCP (format `mcpServers`, używany przez większość klientów):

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

Lokalnie użyj `http://localhost:3000/api/v1/mcp`.

### Narzędzia

Agent widzi tylko narzędzia, do których ma uprawnienia. Jeśli brakuje narzędzia, sprawdź macierz uprawnień agenta.

| Narzędzie | Uprawnienie | Co robi |
| --- | --- | --- |
| `whoami` | zawsze | tożsamość, uprawnienia, zakres |
| `list_projects`, `get_project` | `projects.read` | projekty; `get_project` dołącza zadania i notatki |
| `create_project`, `update_project`, `delete_project` | `projects.create` / `update` / `delete` | |
| `search_tasks`, `get_task` | `tasks.read` | filtry: `project`, `assignee` (`me`, `none`, UUID), `status`, `label`, `due` (`overdue`, `week`, `none`), `parent`, `q` |
| `create_task`, `update_task`, `delete_task` | `tasks.create` / `update` / `delete` | status, osoba, priorytet, termin, etykiety (`labels`), zadanie nadrzędne (`parentKey`) |
| `list_labels` | `tasks.read` | etykiety z liczbą zadań |
| `search_notes`, `get_note` | `notes.read` | |
| `add_note`, `update_note`, `delete_note` | `notes.create` / `update` / `delete` | treść w markdown |
| `list_diagrams`, `get_diagram` | `diagrams.read` | `get_diagram` zwraca kod Mermaid, `version` i stan powiązanych zadań (`refs`); `format: "json"` daje pełny dokument z pozycjami |
| `create_diagram` | `diagrams.create` | diagram z kodu Mermaid (flowchart) albo dokumentu `doc`; układ liczy serwer |
| `edit_diagram` | `diagrams.update` | `ops` (operacje na id węzłów), `mermaid` (zastępuje całość, wymaga `baseVersion`) albo `relayout`; do tego tytuł, opis, przypięcie, projekt |
| `delete_diagram` | `diagrams.delete` | diagram do kosza |
| `attach_file` | `files.create` | plik w base64, do 10 MB |
| `health` | zawsze | stan usługi, ważność klucza, ostrzeżenia |
| `my_activity` | zawsze (sekcje według uprawnień) | skrzynka: nieprzeczytane @wzmianki i powiadomienia, przypisane zadania (`overdue`), przeglądy, cudze zmiany przy obiektach agenta od kursora (`after`), propozycje i `nextActions` |
| `check_permissions` | zawsze | uprawnienia; z `check` i `object` odpowiedź na jedno pytanie |
| `search_people`, `list_people` | `users.read` | osoby i agenci do wzmianek i `assigneeId` |
| `list_artifacts`, `get_artifact` | `artifacts.read` | artefakty HTML; `get_artifact` z `includeHtml` zwraca treść |
| `create_artifact`, `update_artifact`, `delete_artifact` | `artifacts.create` / `update` / `delete` | raport HTML do 2 MB; nowa treść to nowa wersja (`baseVersion` chroni przed nadpisaniem); zmienia tylko autor |
| `get_changes_since` | odczyt projektów, zadań, notatek lub diagramów | zmiany od kursora, także ludzi |
| `search` | odczyt projektów, zadań, notatek lub diagramów | wyszukiwanie pełnotekstowe z tolerancją literówek, tylko w zakresie agenta |
| `list_comments` | `tasks.read` / `notes.read` / `diagrams.read` | komentarze pod zadaniem, notatką lub diagramem |
| `add_comment` | `tasks.update` / `notes.update` / `diagrams.update` | komentarz w markdown, `@Imię Nazwisko` wysyła powiadomienie |
| `list_notifications`, `mark_notifications_read` | zawsze | @wzmianki, przypisania, komentarze, decyzje o propozycjach |
| `list_my_proposals` | zawsze | propozycje w trybie draft i ich status |

Zasób `ap://project/{key}` zwraca kontekst projektu w markdown: opis, zadania według statusu i notatki.

Zasady, które agent powinien znać (serwer przekazuje je w `instructions`):

- klucze obiektów: projekt `WEB`, zadanie `WEB-12` (albo `T-3` bez projektu), notatka `N-8`, diagram `D-4`, artefakt `A-5`;
- statusy: `todo`, `in_progress`, `in_review`, `done`;
- obiekt spoza zakresu nie istnieje (błąd 404), brak uprawnienia daje 403;
- błędy narzędzi wracają jako wynik z `isError` i polskim komunikatem, np. `Błąd 404: Nie znaleziono zadania`;
- usunięcie przenosi obiekt do kosza na 30 dni;
- Hermes sprawdza `my_activity` na starcie sesji i co kilka minut (z `after` = `nextCursor`); @wzmianka (`@Hermes` w komentarzu człowieka) trafia do `mentions`, Hermes odpowiada przez `add_comment`, a przeczytane oznacza `mark_notifications_read`;
- w trybie draft zapis nie zmienia danych: wynik ma `proposed: true` i `changeRequest`, a decyzja przychodzi jako powiadomienie `proposal_decided`.

### Diagramy

Hermes rysuje diagram kodem Mermaid, bez współrzędnych:

```json
{
  "name": "create_diagram",
  "arguments": {
    "title": "Architektura",
    "projectKey": "WEB",
    "mermaid": "flowchart LR\n  user((Klient)) -->|HTTPS| web(Next.js)\n  web --> api[API]\n  subgraph data [Dane]\n    api --> pg[(Postgres)]\n  end\n  %% task: api WEB-12"
  }
}
```

Potem zmienia go operacjami na id z `get_diagram`. Nowe węzły serwer stawia obok sąsiada (albo węzła `near`), a reszty układu, który mógł poprawić człowiek, nie rusza:

```json
{
  "name": "edit_diagram",
  "arguments": {
    "key": "D-1",
    "baseVersion": 1,
    "ops": [
      { "op": "add_node", "id": "redis", "label": "Redis", "shape": "cylinder", "parent": "data", "near": "pg" },
      { "op": "add_edge", "from": "api", "to": "redis", "style": "dashed" }
    ]
  }
}
```

Wynik ma nową `version`, `changes` (dodane, zmienione i usunięte id) i `warnings`, bez pełnego dokumentu. Zasady:

- operacje wchodzą wszystkie albo żadna; błąd wskazuje numer: `Błąd 422: Operacja 2 (add_edge): Nie ma węzła „redis”`;
- `baseVersion` chroni zmiany ludzi: przy nieaktualnej wersji `Błąd 409`, więc Hermes pobiera diagram ponownie i powtarza zmianę;
- `mermaid` w `edit_diagram` zastępuje cały diagram i wymaga `baseVersion`; węzły o tych samych id zachowują pozycje;
- konstrukcje Mermaid, których nie obsługujemy (style, klasy), wracają w `warnings`;
- w trybie draft `edit_diagram` i `create_diagram` zwracają propozycję jak inne zapisy.

### Artefakty

Artefakt (`A-x`) to samodzielna strona HTML, którą agent zostawia jako wynik pracy: raport, zestawienie, wykres, prototyp. Widzą go wszyscy użytkownicy w **Artefaktach**; można go powiązać z projektem i zadaniem.

- Strona działa w piaskownicy: skrypty inline tak, ale bez sieci (`fetch`, zewnętrzne skrypty, czcionki i obrazki są blokowane), bez ciasteczek i dostępu do aplikacji. Obrazki i czcionki osadzaj jako `data:`.
- `POST /artifacts` `{ title, description?, html, projectKey?, taskKey? }`; `PATCH /artifacts/:key` z `html` zapisuje nową wersję (z `baseVersion` 409, gdy ktoś był szybszy). Treść: `GET /artifacts/:key/raw?version=n`.
- W trybie draft artefakty zapisują się od razu (to wynik agenta, nie zmiana cudzych danych).

### Tryb draft

Admin ustawia tryb zapisu agenta w panelu (Administracja → Agenci i klucze API → Tryb zapisu). W trybie draft każde utworzenie, zmiana i usunięcie projektu, zadania, notatki lub diagramu staje się propozycją (REST zwraca HTTP 202 z `ProposedDto`). Decyduje admin, właściciel agenta albo lider projektu na stronie **Propozycje agentów**. Akceptacja wykonuje zmianę w imieniu agenta (zdarzenie ma `approvedBy` i `changeRequestId`). Jeśli obiekt zmienił się od czasu propozycji, propozycja jest oznaczona jako nieaktualna. Komentarze nie przechodzą przez tryb draft, a agent w trybie draft nie usuwa plików.

W trybie pełnym ludzie mogą cofnąć zmianę agenta przyciskiem „Cofnij” w Aktywności (`POST /events/:seq/revert`). Cofnięcie przywraca tylko pola, których od tamtej pory nikt nie zmienił.

Limity są wspólne z REST: `AGENT_RATE_LIMIT` żądań i `AGENT_WRITE_RATE_LIMIT` zapisów na minutę na klucz.

## 3. Webhooki

Agent sam zarządza swoimi webhookami przez REST (`/api/v1/webhooks`) albo MCP (`list_webhooks`, `create_webhook`, `update_webhook`, `delete_webhook`, `test_webhook`, `rotate_webhook_secret`, `get_webhook_deliveries`, `retry_webhook_delivery`). Administrator robi to w panelu agenta, w sekcji **Webhooki**, i tam może wyłączyć agentowi samodzielne zarządzanie (przełącznik **Agent sam zarządza webhookami**): agent nadal widzi webhooki i log dostarczeń, ale zmiany zwracają 403, a narzędzia zapisu znikają z MCP (ADR-024).

```bash
curl -X POST https://projekty.example.com/api/v1/webhooks \
  -H "Authorization: Bearer $AGENTS_PROJECT_KEY" -H "Content-Type: application/json" \
  -d '{"url":"https://hermes.example.com/hooks/agents-project","eventTypes":["notification.mention","notification.assigned","notification.comment","task.status_changed"]}'
```

Odpowiedź zawiera `secret` (`whsec_…`), pokazywany tylko raz.

Opcje webhooka:

- `eventTypes`: lista typów. **Pusta lista oznacza wszystkie zmiany z dziennika, bez powiadomień.** Zmiany: `project.*`, `task.created|updated|status_changed|assigned|deleted|restored`, `note.*`, `diagram.*`, `artifact.*`, `attachment.added|deleted`, `comment.*`, `proposal.*`. Powiadomienia agenta (trzeba je wskazać jawnie): `notification.mention`, `notification.assigned`, `notification.comment`, `notification.proposal`, `notification.proposal_decided`.
- `projectKeys`: zawężenie do wybranych projektów. Pusta lista oznacza cały zakres agenta.
- `includeOwn`: czy wysyłać też zmiany zrobione przez samego agenta (domyślnie `false`).

### Żądanie

```http
POST /hooks/agents-project
Content-Type: application/json
X-AP-Event: task.status_changed
X-AP-Delivery: 0193f1c2-…          (ten sam przy każdej próbie: deduplikuj po nim)
X-AP-Signature: t=1796769103,v1=215c…

{"id":"0193f1c2-…","type":"task.status_changed","createdAt":"…","webhookId":"…",
 "event":{"seq":812,"type":"task.status_changed","objectKey":"WEB-12","actor":{"name":"Anna Nowak","kind":"user"},"data":{"key":"WEB-12","status":["in_progress","in_review"],"statusLabel":"Do przeglądu"},…}}
```

Powiadomienie ma `event: null` i treść w `notification` (ten sam kształt co `GET /api/v1/notifications`):

```json
{"id":"0193f1c3-…","type":"notification.mention","createdAt":"…","webhookId":"…","event":null,
 "notification":{"id":"…","type":"mention","objectType":"task","objectKey":"WEB-12","title":"Logowanie przez SSO",
  "excerpt":"@Hermes sprawdzisz logi?","actor":{"name":"Anna Nowak","kind":"user"},"createdAt":"…","readAt":null}}
```

Po obsłużeniu agent oznacza powiadomienie jako przeczytane (`POST /api/v1/notifications/read` z `notification.id`). Dostarczenie powstaje w tej samej transakcji co powiadomienie, więc nie ginie przy restarcie.

### Weryfikacja podpisu

`v1` to HMAC-SHA256 z sekretem webhooka, liczony z tekstu `"<t>.<surowe body>"`. Odrzucaj żądania starsze niż 5 minut.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(secret: string, header: string, rawBody: string): boolean {
  const p = Object.fromEntries(header.split(',').map((x) => x.split('=')));
  const t = Number(p.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const got = Buffer.from(p.v1 ?? '', 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}
```

### Dostarczanie

- Odpowiedź 2xx w ciągu 10 s oznacza, że żądanie dotarło. Odbiorca nie musi czekać z odpowiedzią na zakończenie przetwarzania.
- Nieudane dostarczenie jest ponawiane do 8 razy, z odstępami od 10 s do 15 h (łącznie ok. 24 h). Przekierowania nie są obsługiwane.
- Po 20 dostarczeniach z rzędu, które wyczerpały ponowienia, webhook wyłącza się sam, a powód widać w panelu.
- Panel pokazuje dziennik dostarczeń (status, kod HTTP, czas, błąd) i pozwala ponowić dostarczenie albo wysłać `ping`.
- Na produkcji dozwolone są tylko adresy `https://` w sieci publicznej (ochrona SSRF).
- Kolejność dostarczeń nie jest gwarantowana (wysyłka równoległa, ponowienia). Gdy kolejność ma znaczenie, porządkuj po `event.seq`.

## 4. Odpytywanie (gdy webhooki nie wchodzą w grę)

```bash
curl -H "Authorization: Bearer $AGENTS_PROJECT_KEY" "https://projekty.example.com/api/v1/events?after=812"
```

Zapamiętaj `nextCursor` i podaj go w następnym wywołaniu. Ten sam mechanizm daje narzędzie MCP `get_changes_since` (pole `next_cursor`). Rozsądny interwał to 15–60 s.

## 5. Dziesięć scenariuszy testowych

Każdy scenariusz jest automatycznym testem w `apps/api/test/mcp.test.ts`, który łączy się prawdziwym klientem MCP. Przy wdrożeniu Hermesa przejdź je ręcznie na środowisku testowym.

| # | Scenariusz | Oczekiwany wynik |
| --- | --- | --- |
| 1 | Hermes się przedstawia: `whoami`, `tools/list` | nazwa, uprawnienia i zakres; lista narzędzi zgodna z macierzą uprawnień |
| 2 | Poznaje projekt: `list_projects`, `get_project WEB`, zasób `ap://project/WEB` | projekty z zakresu; zadania i notatki projektu; kontekst w markdown |
| 3 | Tworzy zadanie i przypisuje osobę (`list_people` → `create_task`) | zadanie `WEB-n` z autorem „Hermes (agent)”, priorytetem i terminem |
| 4 | Człowiek zmienia status zadania, Hermes to zauważa (`get_changes_since` z kursorem albo webhook) | jedno zdarzenie `task.status_changed` z nazwiskiem osoby; webhook w < 5 s |
| 5 | Przesuwa zadanie: `update_task` (status, priorytet) | nowy status na tablicy u ludzi bez odświeżania (SSE); pusta zmiana daje „Brak zmian do zapisania” |
| 6 | Szuka zadań: „moje”, po statusie, po tekście | poprawnie zawężone wyniki |
| 7 | Prowadzi notatki: `add_note`, `update_note`, `search_notes`, `get_note` | notatka w projekcie, przypięta, znajdowana po treści |
| 8 | Dołącza raport: `attach_file` do zadania | plik widoczny w zadaniu i w zakładce Pliki projektu |
| 9 | Granice: zadanie z projektu spoza zakresu, narzędzie bez uprawnienia | błąd 404; narzędzia nie ma na liście; błąd widoczny w panelu agenta |
| 10 | Sprząta: `delete_task` | zadanie w koszu, człowiek może je przywrócić przez 30 dni |

Faza 5 dodaje dwa scenariusze w tym samym pliku: odpowiedź na @wzmiankę (powiadomienie → `list_comments` → `add_comment` → `mark_notifications_read`, wyszukiwanie, etykiety) oraz tryb draft (propozycja zamiast zapisu, akceptacja, powiadomienie z decyzją). Diagramy mają trzy kolejne: rysowanie architektury z Mermaid i dopisywanie węzłów operacjami, czytelne błędy (409, 422, brak `baseVersion`) oraz tryb draft i narzędzia zależne od uprawnień.

Do tego testy w `apps/api/test/realtime.test.ts` sprawdzają webhooki (podpis, filtry, ponowienia, ping, rotację sekretu), restart workera bez utraty zdarzeń, SSE, rotację kluczy, listę IP, statystyki użycia i zadania konserwacyjne.

## 6. Diagnostyka

- **401**: nieznany, wygasły lub odwołany klucz, albo agent jest wstrzymany.
- **403 „Ten klucz API nie jest dozwolony z adresu …”**: sprawdź listę IP klucza.
- **403 / brak narzędzia**: brakuje uprawnienia w macierzy agenta.
- **404**: obiekt jest poza zakresem agenta albo leży w koszu.
- **429**: przekroczony limit na minutę; ponów po czasie z nagłówka `Retry-After` (z przyrostkiem limitu: `Retry-After-agent`, `Retry-After-agentWrite` albo `Retry-After-agentIp`, gdy wszystkie klucze z jednego adresu IP przekroczyły łącznie `AGENT_IP_RATE_LIMIT`, domyślnie 3000/min).
- **403 „Agent w trybie draft nie dodaje plików”**: w trybie draft pliki dodaje człowiek.
- Panel agenta pokazuje wywołania i błędy (24 h / 7 dni / 30 dni), ostatnie błędy z komunikatem oraz dziennik webhooków.
