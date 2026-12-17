# Podręcznik administratora: Agents Project 1.0

Dla administratorów aplikacji (rola Admin) i osoby, która ją utrzymuje. Procedury awaryjne, wdrożenie i alerty są w [runbooku](runbook.md).

## Użytkownicy

**Administracja → Użytkownicy:**

- **Zaproś**: e-mail i rola. Link jest ważny 72 h; nowe zaproszenie unieważnia poprzednie; niewykorzystane można odwołać.
- **Rola** (Viewer, Member, Admin) zmienia się od razu. Ostatniego aktywnego administratora nie da się zdegradować ani zablokować.
- **Zablokuj** kończy wszystkie sesje osoby i blokuje logowanie. Dane i historia zostają.
- **Usunięcie konta** robi sama osoba (menu konta albo aplikacja iOS, [ADR-027](architektura.html)). Konto znika z listy, treści zostają podpisane „Usunięty użytkownik”, agenci tej osoby tracą właściciela: ustaw nowego w Agentach. W dzienniku zostaje zdarzenie `user.deleted`. Ten sam adres możesz zaprosić ponownie jako nowe konto.
- **Konto pokazowe** (tylko serwer z `DEMO_ACCOUNTS=true`, [ADR-026](architektura.html)): loguje się bez TOTP, nie zmieni hasła ani TOTP, nie może być administratorem. Do recenzji App Store i prezentacji ([instancja-demo.md](instancja-demo.md)).
- **Utwórz konto** (bez e-maila): imię, e-mail i rola. Dostajesz losowe hasło tymczasowe, pokazane jeden raz; przekaż je osobiście lub bezpiecznym kanałem. Przy pierwszym logowaniu osoba ustawia własne hasło i włącza weryfikację dwuetapową.
- **Weryfikacja dwuetapowa (TOTP)** jest obowiązkowa dla wszystkich poza kontami pokazowymi. Kolumna „Weryfikacja 2FA” pokazuje, kto jeszcze jej nie skonfigurował. Konto bez TOTP widzi tylko ekran konfiguracji.
- **Resetuj 2FA** (zgubiony telefon i kody zapasowe): kasuje sekret i kody, kończy sesje; po zalogowaniu hasłem osoba połączy aplikację od nowa. Upewnij się, że prośba pochodzi od właściciela konta. Własnego TOTP nie zresetujesz: poproś innego administratora.
- Reset hasła robi sam użytkownik („Nie pamiętasz hasła?”). Reset kończy wszystkie jego sesje.

## Agenci i klucze API

**Administracja → Agenci i klucze API.** Szczegóły integracji: [docs/hermes.md](hermes.md), dokumentacja API: `/api/v1/docs`.

- **Uprawnienia**: macierz zasób × akcja (projekty, zadania, notatki, diagramy, artefakty, pliki, użytkownicy × odczyt, tworzenie, zmiana, usuwanie). Gotowe zestawy nad macierzą: **Tylko odczyt**, **Asystent** (domyślny), **Pełny dostęp**. Nadawaj minimum potrzebne do pracy.
- **Pakiet startowy**: po utworzeniu agenta, wydaniu nowego klucza i rotacji okno z kluczem ma zakładki **Pakiet startowy** (zip ze skillem, `.env` z kluczem, `mcp.json` i promptem), **Prompt startowy** (do skopiowania; opcjonalnie z kluczem w treści), **Klient MCP** i **REST (curl)**. Zip powstaje w przeglądarce i zawiera sekret: przekaż go agentowi bezpiecznym kanałem. Skill ma wersję przypiętą do wersji aplikacji (plik `VERSION`, np. `1.0.0+3f9a1c0b2e`); po aktualizacji aplikacji albo zmianie uprawnień agent sam pobiera nowszy przez `GET /me/skill/version` i `GET /me/skill/bundle`, bez ponownego przekazywania zipa. W szczegółach agenta sekcja **Połączenie i instrukcje** pokazuje listę kontrolną (klucz, pierwsze połączenie, webhook, pierwszy artefakt), skill do pobrania bez klucza i listę możliwości agenta.
- **Lista agentów**: wyszukiwarka, filtr statusu, oznaczenia „Czeka na pierwsze połączenie” i „Klucz wygasa”, liczba artefaktów agenta.
- **Zakres**: wszystkie projekty, wybrane projekty albo projekty danego lidera; osobno obiekty bez projektu. Poza zakresem agent nie widzi obiektów (dostaje 404), nie dostaje o nich powiadomień, zdarzeń ani etykiet.
- **Tryb**: „pełny” albo „draft” (każda zmiana jest propozycją do akceptacji człowieka; w trybie draft agent nie może też dodawać ani usuwać plików).
- **Właściciel agenta** rozpatruje jego propozycje i może cofać jego zmiany.
- **Klucze**: `ap_live_…`, widoczne tylko raz przy wydaniu. Ważność 30, 90 lub 365 dni albo bez terminu (przypomnienie e-mailem przed wygaśnięciem). Opcjonalna lista dozwolonych adresów IP/CIDR. **Rotacja** daje nowy klucz, a stary działa jeszcze przez okres przejściowy (0, 1, 24 h, 7 dni). **Odwołanie** działa natychmiast.
- **Limity** na klucz: 120 żądań i 30 zapisów na minutę; łącznie 3000 żądań na minutę ze wszystkich kluczy z jednego adresu IP (zmienne `AGENT_*_RATE_LIMIT`).
- **Statystyki**: liczba wywołań, błędy z treścią odpowiedzi, odmowy (403, 429).
- **Webhooki**: adres `https://` w sieci publicznej, powiadomienia agenta (@wzmianki, przypisania, komentarze, propozycje, decyzje), wybrane typy zmian i projekty. Podpis `X-AP-Signature` (HMAC). Webhook wyłącza się sam po serii nieudanych dostarczeń; dostarczenia można przejrzeć i ponowić. Przełącznik **Agent sam zarządza webhookami** (domyślnie włączony) pozwala agentowi zakładać i zmieniać własne webhooki przez API i MCP; po wyłączeniu robi to tylko administrator, a agent widzi je bez możliwości zmian.

## Aplikacja mobilna (iOS)

**Administracja → Aplikacja mobilna.** Integracja dla zespołu aplikacji: [docs/aplikacja-ios.md](aplikacja-ios.md).

- **Klucze**: klucz aplikacji `ap_app_…` (i kod QR z adresem serwera) wpuszcza aplikację na serwer; nie zastępuje hasła ani TOTP. Widoczny tylko raz. **Rotacja** z okresem przejściowym (domyślnie 7 dni), **odwołanie** natychmiast; opcja „wyloguj urządzenia” kończy też sesje zalogowane tym kluczem.
- **Urządzenia**: każde logowanie z aplikacji to osobne urządzenie (nazwa, model, wersja, ostatnia aktywność, push, App Attest). **Wyloguj** kończy sesję od razu. Zablokowanie konta i zmiana hasła wylogowują wszystkie telefony tej osoby.
- **Powiadomienia**: klucz APNs (.p8) z konta Apple Developer, na którym opublikowano aplikację, z Key ID, Team ID i Bundle ID. Klucz jest zaszyfrowany i nie wraca do przeglądarki. **Wyślij test na mój telefon** sprawdza połączenie z Apple; błąd Apple (np. `InvalidProviderToken`) widać przy kluczu.
- **Zasady**: nazwa instancji w aplikacji, minimalna wersja aplikacji (starsze dostają ekran aktualizacji), wylogowanie po bezczynności i bezwzględny limit sesji, Face ID przy otwarciu, treść powiadomień na ekranie blokady (domyślnie prywatna: Apple widzi tylko „Nowe powiadomienie”), przypinanie certyfikatu.
- **App Attest**: po podaniu identyfikatora aplikacji (Team ID.Bundle ID) serwer sprawdza u Apple, że logowanie pochodzi z oryginalnej aplikacji. Opcja **Wymagaj App Attest** blokuje skrypty i zmodyfikowane aplikacje, ale też symulatory i urządzenia bez App Attest.
- **Przekazanie połączenia**: aplikacja Agents Project działa na iPhonie i iPadzie z iOS 27 (dystrybucja przez App Store od wersji 1.0). Użytkownik wpisuje adres serwera i skanuje kod QR klucza; zamiast kodu możesz wysłać link `agentsproject://connect?…` z okna klucza (otwarty na telefonie łączy od razu). Jeden klucz może służyć całej organizacji; osobne klucze (np. dla działów albo „App Review”) pozwalają odwołać dostęp części urządzeń. Instrukcja dla użytkowników: [podręcznik użytkownika](podrecznik-uzytkownika.md#aplikacja-na-iphone-i-ipad).
- **Minimalna wersja**: podnoś dopiero po wydaniu nowej wersji w App Store i tylko gdy starsza nie działa z serwerem; App Store udostępnia aktualizację z opóźnieniem do doby, a starsze wersje dostają ekran aktualizacji.
- **Z telefonu** administrator może zarządzać tym samym co w przeglądarce, ale każda zmiana w administracji wymaga świeżego kodu TOTP (do 10 minut).
- **Audyt**: zdarzenia `mobile.*` (klucze, zasady, urządzenia, push) oraz `via: mobile`, `deviceId` i `appVersion` przy każdej zmianie danych z aplikacji.

## Poczta i powiadomienia

Administracja → Poczta i powiadomienia (ADR-023). Ustawienia w panelu mają pierwszeństwo przed `SMTP_URL` i `MAIL_FROM`; bez nich poczta idzie przez serwer z `.env`.

- **Dostawca**: gotowe ustawienia Brevo, Resend, Amazon SES, własny SMTP i Mailpit (tylko lokalnie). Hasło SMTP jest szyfrowane i nie wraca do przeglądarki. Po zapisie wyślij test na swój adres; wynik widać od razu.
- **Brevo Free (zalecany, 0 zł)**: załóż konto na brevo.com, w Senders, Domains & Dedicated IPs dodaj i zweryfikuj domenę nadawcy (rekordy DKIM i SPF `include:spf.brevo.com` w DNS), w SMTP & API skopiuj login (`…@smtp-brevo.com`) i wygeneruj klucz SMTP. W panelu wybierz Brevo, wklej login i klucz, ustaw adres nadawcy w zweryfikowanej domenie. Darmowy plan: 300 wiadomości dziennie.
- **Zwroty**: adres webhooka z zakładki Dostawca wklej w Brevo → Transactional → Settings → Webhook (zdarzenia Hard bounce, Invalid email, Blocked, Spam, Unsubscribed). Takie adresy trafiają do **Blokad**; reset hasła idzie mimo skargi na spam, ale nie na adres po twardym zwrocie.
- **Limit dzienny**: przy 90% limitu e-maile zbiorcze i przypomnienia o kluczach czekają do północy (Europe/Warsaw); zaproszenia i resety haseł wychodzą zawsze.
- **Dziennik wysyłek**: każda wiadomość z 90 dni. Nieudaną próbę system ponawia (1 min, 5 min, 30 min, 2 h); po ostatniej możesz wysłać ponownie ręcznie przez 3 dni. Treść wysłanych wiadomości (linki z tokenami) nie zostaje w bazie.
- **Zasady powiadomień**: domyślne kanały (e-mail, push) dla typów, typy obowiązkowe, opóźnienie e-maila zbiorczego (5 min – raz dziennie) i godziny ciszy. Każdy wybiera własne typy w menu powiadomień (dzwonek), poza obowiązkowymi.
- **Szablony**: temat i tekst nad przyciskiem dla zaproszenia, resetu hasła, e-maila zbiorczego i przypomnienia o kluczach oraz wspólna stopka. Tytuł, przycisk i link ustawia system.

## Agent AI

Administracja → Agent AI (ADR-029). Wyłączony, dopóki go nie włączysz.

- **Dostawca**: Claude (Anthropic, domyślnie `claude-opus-5-5`), OpenAI, DeepSeek albo serwer zgodny z OpenAI (OpenRouter, Ollama, vLLM: wpisz adres API). Klucz jest szyfrowany i nie wraca do przeglądarki; zmiana dostawcy go usuwa. **Pobierz listę** podpowiada modele, **Testuj** sprawdza połączenie przed zapisem. Ceny za milion tokenów uzupełniają się dla znanych modeli; służą do liczenia kosztów i budżetu.
- **Nazwa agenta** to nazwa do wzmianek (`@Agent AI`) i podpis odpowiedzi; **Dodatkowe instrukcje** dopisują zasady zespołu.
- **Dostęp i limity**: role z dostępem (Viewer tylko czyta), wzmianki i odpowiadanie innym agentom (domyślnie wyłączone, chroni przed pętlami), budżet miesięczny w USD, dzienny limit zapytań na osobę, kroki i zmiany na jedno zapytanie, przechowywanie rozmów (domyślnie 90 dni).
- **Zużycie**: zapytania, tokeny, koszt dzienny, budżet, osoby i narzędzia. **Zapytania**: dziennik z kosztem i krokami; przy prywatnych rozmowach bez treści, przy wzmiankach z odpowiedzią.
- Przebiegi wykonuje worker (`RUN_WORKER`); bez niego wiadomości czekają w kolejce. Treści wysyłane agentowi trafiają do wybranego dostawcy: jeśli dane nie mogą opuścić firmy, użyj modelu lokalnego.

## Konfiguracja

Pełna lista zmiennych z opisami: [`.env.prod.example`](../.env.prod.example). Najważniejsze:

| Zmienna | Domyślnie | Znaczenie |
| --- | --- | --- |
| `DOMAIN` | brak | Domena; Caddy pobiera dla niej certyfikat TLS |
| `API_KEY_PEPPER` | brak (wymagana) | Sekret HMAC kluczy API i szyfrowania sekretów webhooków. **Zmiana unieważnia wszystkie klucze i webhooki.** |
| `SESSION_TTL_DAYS` / `SESSION_MAX_DAYS` | 14 / 30 | Wygaśnięcie sesji po bezczynności / bezwzględnie od zalogowania |
| `LOGIN_LOCKOUT_ATTEMPTS` | 10 | Nieudane logowania na konto w ciągu 15 minut przed blokadą |
| `AUTH_RATE_LIMIT` | 10 | Próby logowania, resetu i zaproszeń na minutę z jednego IP |
| `AGENT_RATE_LIMIT` / `AGENT_WRITE_RATE_LIMIT` / `AGENT_IP_RATE_LIMIT` | 120 / 30 / 3000 | Limity agentów na minutę |
| `STORAGE_DRIVER` | `fs` | Pliki na wolumenie (`fs`) albo w S3/R2 (`s3` + `S3_*`) |
| `SMTP_URL`, `MAIL_FROM` | brak | Poczta, gdy dostawca nie jest ustawiony w panelu Administracja → Poczta i powiadomienia |
| `BACKUP_*` | brak | Kopie zapasowe (runbook, sekcja Backup) |
| `METRICS_PORT`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `SENTRY_DSN` | puste | Monitoring; puste = wyłączone |

Pliki: przy `fs` wolumen `uploads` jest w backupie. Przy `s3` włącz w buckecie wersjonowanie i regułę usuwania starych wersji (np. po 30 dniach): to jest kopia zapasowa plików.

## Bezpieczeństwo

Podsumowanie mechanizmów i wyniki przeglądu OWASP ASVS L2: [docs/bezpieczenstwo.md](bezpieczenstwo.md). W skrócie dla administratora:

- Każda zmiana danych (ludzi i agentów) jest w dzienniku zdarzeń (Aktywność, `GET /events`).
- Logi API zawierają nieudane logowania i blokady kont (`auth.login_failed`, `auth.login_locked`) bez adresów e-mail.
- Panele monitoringu nie są wystawione do internetu; dostęp tylko przez tunel SSH.

<a id="lista-kontrolna-uruchomienia"></a>
## Lista kontrolna uruchomienia 1.0

- [ ] Sekrety w `.env.prod` wygenerowane losowo; `API_KEY_PEPPER` i `BACKUP_PASSPHRASE` w sejfie haseł poza serwerem.
- [ ] `https://DOMAIN` ma ważny certyfikat; `http://` przekierowuje na `https://`.
- [ ] `GET /api/v1/health/ready` zwraca `database: true, redis: true`.
- [ ] Pierwszy administrator utworzony; zaproszenie testowe dociera e-mailem (sprawdź też folder spam).
- [ ] Alertmanager wysyła e-mail: testowy alert `dc exec alertmanager amtool alert add test severity=warning --alertmanager.url=http://localhost:9093` (alias `dc` z runbooka).
- [ ] GlitchTip odbiera błędy: projekt utworzony, `SENTRY_DSN` ustawiony.
- [ ] Backup w cron, pierwszy backup udany, **test odtworzenia wykonany i wpisany do dziennika niżej**.
- [ ] Rekord DNS z TTL 300 s (szybsze przełączenie przy odtworzeniu serwera).
- [ ] Agent Hermes skonfigurowany z minimalnymi uprawnieniami i właściwym zakresem; klucz przekazany bezpiecznym kanałem.
- [ ] Test obciążeniowy k6 na środowisku testowym zaliczony ([docs/testy-obciazeniowe.md](testy-obciazeniowe.md)).

## Dziennik testów odtworzenia

| Data | Kopia | Czas odtworzenia | Zadania / zdarzenia | Kto | Uwagi |
| --- | --- | --- | --- | --- | --- |
| 2026-12-09 | dev, baza 1,4 GB (syntetyczna) | 21 s | 12 / 2 000 056 | zespół | Test skryptu przed wydaniem; kopia szyfrowana, kontrola spójności OK |
