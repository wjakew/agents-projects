# Bezpieczeństwo: przegląd OWASP ASVS L2 (wydanie 1.0)

Przegląd z 2026-12-09 według OWASP ASVS 4.0.3, poziom 2. Metoda: przegląd kodu ścieżka po ścieżce (API, UI, konfiguracja wdrożenia) i testy penetracyjne API w zestawie testów (`apps/api/test/security.test.ts` oraz testy uprawnień w pozostałych plikach). Testy uruchamiają się przy każdym `pnpm test` na prawdziwym Postgresie i Redisie.

## Wyniki

Status: **naprawione** (z testem regresji), **zaakceptowane** (ryzyko opisane i świadomie przyjęte) albo **odłożone** (do zrobienia po 1.0).

| # | Waga | ASVS | Problem | Status |
| --- | --- | --- | --- | --- |
| F1 | średnia | V4.1.3 | Agent w trybie draft mógł dodawać pliki bez akceptacji człowieka | naprawione: 403 dla REST i MCP |
| F2 | średnia | V12.6.1 | SSRF w webhookach przez DNS rebinding (sprawdzenie adresu i połączenie rozwiązywały nazwę osobno) | naprawione: kontrola adresu w chwili połączenia (`lookup` z blokadą sieci prywatnych), bez puli połączeń, dodatkowe zakresy IPv6 (NAT64, 6to4, IPv4-mapped) |
| F3 | średnia | V5.1.5 | Otwarte przekierowanie po logowaniu (`?next=/\evil.com`) | naprawione: `next` musi rozwiązać się do tej samej domeny |
| F4 | średnia | V14.4.3 | Brak Content-Security-Policy; obrazki z obcych domen w markdownie agentów jako piksele śledzące | naprawione: CSP z nonce na każde żądanie (`script-src 'nonce-…' 'strict-dynamic'`, `img-src 'self' data: blob:`, `frame-ancestors 'none'`), Permissions-Policy |
| F5 | średnia | V3.3.2 | Sesja bez bezwzględnego limitu (przedłużana bez końca) | naprawione: limit 30 dni od zalogowania (`SESSION_MAX_DAYS`), „Wyloguj ze wszystkich urządzeń” |
| F6 | średnia | V2.1.5–2.1.7 | Brak zmiany hasła; brak odrzucania popularnych haseł | naprawione: `POST /auth/password` z obecnym hasłem (wylogowuje inne urządzenia), lokalna lista popularnych i przewidywalnych haseł dla zaproszeń, resetu i zmiany |
| F7 | nisko-średnia | V4.2.1 | Cofnięcie zmiany agenta obniżało wymagania usuwania (Member mógł usunąć projekt utworzony przez agenta albo komentarz agenta) | naprawione: projekt, obiekt zmieniany później przez ludzi i komentarz agenta cofa właściciel agenta, lider projektu albo administrator |
| F8 | nisko-średnia | V4.1.3 | Powiadomienie o przypisaniu ujawniało tytuł zadania agentowi spoza zakresu | naprawione: filtr uprawnień i zakresu dla każdego powiadomienia agenta |
| F9 | nisko-średnia | V4.1.3 | Otwarty strumień SSE używał uprawnień z chwili połączenia | naprawione: uprawnienia i zakres odświeżane przy okresowym sprawdzeniu klucza/sesji |
| F10 | niska | V4.1.3 | Lista etykiet z liczbami zadań ignorowała zakres agenta | naprawione |
| F11 | niska | V14.2.3 | Skrypt dokumentacji API z CDN bez SRI | naprawione: przypięty plik z `integrity` i CSP ograniczonym do jego ścieżki |
| F12 | niska | V2.2.1 | Limit logowań tylko per IP; stare linki resetu hasła ważne po wysłaniu nowego | naprawione: blokada konta po 10 nieudanych próbach na 15 minut, ważny tylko najnowszy link |
| F13 | niska | V7.1.3 | Nieudane logowania i wylogowania nie były zapisywane | naprawione: logi `auth.login_failed`, `auth.login_locked`, `auth.logout` (bez e-maili), zdarzenia `auth.password_changed`, `auth.logout_all` |
| F14 | niska | V8.2.1 | Odpowiedzi API z danymi osobowymi bez `Cache-Control` | naprawione: `no-store` dla `/api/v1/*` |
| F15 | niska | V13.1 | Parser JSON 16 MB dla `/mcp` działał przed uwierzytelnieniem | naprawione: duży limit tylko z nagłówkiem klucza w poprawnym formacie, inaczej 1 MB |
| F16 | niska | V11.1 | Nieoczekiwany błąd przy wykonaniu propozycji zostawiał ją jako „zaakceptowaną” | naprawione: status `failed` z powodem |
| F17 | informacyjna | V3.4.4 | Ciasteczko sesji bez prefiksu `__Host-` | odłożone: zmiana nazwy ciasteczka wyloguje wszystkich; zrobić przy najbliższym wydaniu wymagającym ponownego logowania |
| F18 | informacyjna | V14.1 | Redis bez hasła w sieci wewnętrznej | naprawione: `--requirepass` (`REDIS_PASSWORD`) |
| F19 | informacyjna | V6.4 | Klucz szyfrowania sekretów webhooków wyprowadzany z `API_KEY_PEPPER` | zaakceptowane: rotacja peppera i tak unieważnia klucze; opisane w runbooku. Osobny, wersjonowany klucz po 1.0 |
| F20 | średnia | V14.2.1 | Znane podatności w zależnościach (`pnpm audit --prod`: 28, w tym 7 wysokich) | naprawione: aktualizacja, `pnpm audit --prod` bez uwag |
| F21 | operacyjna | V13 | Limit 600/min per IP i endpoint obejmował agentów; 25 agentów z jednego hosta (Hermes) trafiało w limit | naprawione: osobny limit dla żądań z kluczem API (`AGENT_IP_RATE_LIMIT`, 3000/min); limity per klucz bez zmian |

### Zależności (F20)

`pnpm audit --prod` z 2026-12-09 zgłaszał 28 podatności (7 wysokich, 20 średnich, 1 niską) w nodemailerze, pakietach OpenTelemetry i postcss (przez Next.js). Zespół zgodził się na wyjątek od zasady przypinania wersji z połowy 2026 dla poprawek bezpieczeństwa. Po aktualizacji audyt nie zgłasza nic.

| Pakiet | Było | Jest | Uwagi |
| --- | --- | --- | --- |
| nodemailer | 7.0.13 | 10.6.5 | API `createTransport`/`sendMail` bez zmian; sprawdzone wysłanie wiadomości z polskimi znakami |
| @opentelemetry/sdk-node, eksportery, instrumentation-http | 0.218.0 | 0.223.2 | ostatnia linia 2.x; linia 3.x (0.30x) odłożona |
| @opentelemetry/resources, sdk-metrics | 2.7.1 | 2.12.1 | |
| instrumentacje pg / express / nestjs-core / ioredis | 0.70 / 0.66 / 0.64 / 0.66 | 0.76.0 / 0.71.1 / 0.70.0 / 0.71.0 | |
| @sentry/node | 10.55.0 | 10.78.0 | ta sama wersja główna |
| postcss (zależność Next.js 15.5.29) | 8.4.31 | 8.5.34 | `pnpm.overrides` w głównym `package.json`; usunąć, gdy Next.js podniesie postcss |

Skutek uboczny: nowa instrumentacja HTTP używa stabilnych konwencji OpenTelemetry. Metryka `http_server_duration` (ms) to teraz `http_server_request_duration` (sekundy) z etykietami `http_request_method`, `http_route`, `http_response_status_code`. Alerty i dashboard zaktualizowane; histogram ma granicę 0,2 s, równą progowi p95.

## Obszary sprawdzone bez uwag

- **V2 hasła:** Argon2id (19 MiB, t=2), 12–128 znaków, stały czas odpowiedzi dla nieistniejących kont.
- **V2.5 odzyskiwanie:** tokeny 256 bitów, w bazie skrót SHA-256, 1 h, jednorazowe, reset kończy wszystkie sesje, odpowiedź nie zdradza istnienia konta.
- **V3 sesje:** token 256 bitów, w bazie tylko skrót, nowy token przy logowaniu, `HttpOnly`, `SameSite=Lax`, `Secure` na produkcji; wylogowanie usuwa sesję po stronie serwera; blokada konta kończy sesje.
- **V3.5 klucze API:** 240 bitów, HMAC z pepperem, ważność i odwołanie sprawdzane przy każdym żądaniu, opcjonalna lista IP, nigdy w adresie URL.
- **V4 kontrola dostępu:** domyślna odmowa (globalny guard, `@AgentAllowed`, `@Roles`), uprawnienia sprawdzane w serwisach, obiekty spoza zakresu agenta zwracają 404; webhooki, klucze, powiadomienia i zapisane filtry przypięte do właściciela.
- **V4.2.2 CSRF:** `SameSite=Lax` i odrzucanie obcego `Origin` dla metod zmieniających dane; brak CORS.
- **V5 walidacja i wstrzyknięcia:** Zod dla wszystkich wejść, brak `sql.raw`, parametry w wyszukiwaniu z ucieczką `LIKE`; markdown bez surowego HTML (react-markdown), jedyny skrypt inline jest stały i ma nonce.
- **V7.4 błędy:** RFC 9457, odpowiedzi 500 bez szczegółów, stosy tylko w logach i GlitchTip (bez ciasteczek, nagłówków uwierzytelnienia i treści żądań).
- **V12 pliki:** limit 25 MB, nazwy bez ścieżek i znaków sterujących, klucze magazynu generowane przez serwer, inline tylko PNG/JPEG/GIF/WebP, reszta jako załącznik z `CSP: sandbox` i `nosniff`.
- **V13 API:** idempotencja per podmiot z porównaniem treści, limity per IP i per klucz w Redisie.
- **V14 konfiguracja:** kontenery jako `node`, `NODE_ENV=production`, start bez `API_KEY_PEPPER` niemożliwy, brak domyślnych haseł w Compose, HSTS, tylko porty 80/443, panele monitoringu na `127.0.0.1`.

## Testy penetracyjne API (automatyczne)

`apps/api/test/security.test.ts` (faza 6) oraz wcześniejsze scenariusze w `auth`, `agents`, `agents-limits`, `work`, `collab`, `mcp`, `realtime`:

- blokada konta po serii nieudanych logowań, także dla poprawnego hasła;
- zmiana hasła: złe obecne hasło, popularne hasło, wylogowanie innych urządzeń;
- bezwzględny limit sesji, wylogowanie ze wszystkich urządzeń, unieważnianie starszych linków resetu;
- `Cache-Control: no-store`;
- draft bez plików, zakres agenta w powiadomieniach i etykietach, uprawnienia cofania;
- SSRF: adresy prywatne, NAT64 i rozwiązywanie nazw w chwili połączenia;
- wcześniej: IDOR między agentami i projektami, eskalacja ról, ochrona ostatniego administratora, CSRF (`Origin`), limity per klucz, lista IP, odwołanie klucza w trakcie strumienia SSE.

## Aplikacja mobilna iOS (ADR-022, M0–M4)

- **Wejście na serwer:** klucz aplikacji `ap_app_` (240 bitów, HMAC z pepperem) w każdym żądaniu; odwołanie i wygaśnięcie sprawdzane za każdym razem.
- **Sesje:** access 15 minut, refresh jednorazowy z wykrywaniem ponownego użycia (po 30 s kończy sesję urządzenia), bezczynność i bezwzględny limit z zasad; w bazie tylko skróty tokenów. Zablokowanie konta, zmiana hasła, wylogowanie zdalne i odwołanie klucza z wylogowaniem urządzeń kończą sesje od razu.
- **Powiązanie z urządzeniem:** DPoP (RFC 9449, ES256, klucz w Secure Enclave), jednorazowe `jti` w Redisie, `ath` dla tokenu; obowiązkowy przy logowaniu, refresh, step-up, `/stream` i administracji.
- **Oryginalna aplikacja:** App Attest przy logowaniu (łańcuch do Apple App Attestation Root CA wbudowanego w kod, nonce z wyzwania i odcisku klucza DPoP, identyfikator aplikacji, licznik 0, jednorazowy keyId); sprawdzany przed hasłem.
- **Operacje wrażliwe:** step-up kodem TOTP (do 10 minut) dla zmian administracyjnych, zmiany hasła i wylogowania innych urządzeń.
- **Push:** klucz .p8 szyfrowany AES-256-GCM (HKDF z pepperem); domyślnie Apple nie widzi treści ani kluczy obiektów, treść dostaje tylko odbiorca przez 24 h z kontrolą dostępu w chwili odczytu; nieważne tokeny APNs usuwane. W trybie przekaźnika (ADR-031) instancja trzyma tylko klucz klienta `ap_rly_` (szyfrowany jak .p8, sprawdzany w przekaźniku przed zapisem), a .p8 zostaje u wydawcy; przekaźnik sam ustala Bundle ID i nie zapisuje treści powiadomień w logach.

Testy: `mobile.test.ts`, `mobile-session.test.ts`, `mobile-push.test.ts`, `mobile-attest.test.ts`, `app-attest.test.ts`, `apns.test.ts` oraz przekrojowy `mobile-security.test.ts`: każdy endpoint kontraktu bez klucza aplikacji (także z ważnym tokenem), bez sesji ze złośliwą treścią (nigdy 2xx ani 5xx), endpointy administracyjne dla członka zespołu (403 z przeglądarki i aplikacji), klucz agenta i ciasteczko zamiast tokenu urządzenia, sekrety w bazie i odpowiedziach, wygasły token, blokada konta, wylogowane urządzenie.

Ryzyka: `GET /mobile/push/{pushId}` nie wymaga DPoP (rozszerzenie powiadomień nie odświeża tokenów), więc chroni je access token (15 minut), właściciel powiadomienia i 24 h ważności. Asercje App Attest przy kolejnych żądaniach nie są potrzebne, bo klucz DPoP poświadczony przy logowaniu nie opuszcza Secure Enclave. Serwery innych organizacji wysyłają push przez przekaźnik wydawcy `agents-project-push-api` (ADR-031): nie dostają klucza .p8, ale klient z ważnym kluczem `ap_rly_` może wysłać powiadomienie na każdy znany mu token aplikacji, więc klucze przekaźnika wydajemy tylko znanym instancjom i odwołujemy je w `clients.json`. Testy trybu przekaźnika: `mobile-push-relay.test.ts`, `push-transport.test.ts`.

## Agent AI (ADR-029)

- **Uprawnienia:** agent działa zawsze w imieniu osoby i przez te same serwisy (kontekst delegacji), więc nie ma szerszych uprawnień niż ona; Viewer dostaje tylko narzędzia do odczytu. Wbudowany principal nie ma kluczy API ani logowania; `PATCH /agents/{id}` i lista agentów go pomijają.
- **Klucz dostawcy:** AES-256-GCM, klucz z HKDF(APP_SECRET, `ap-assistant`); w API tylko podpowiedź `…abcd`, nigdy cały klucz. Zmiana dostawcy usuwa zapisany klucz (żeby nie wysłać go do innego adresu).
- **Adres API (SSRF):** `baseUrl` (np. Ollama w sieci firmowej) ustawia tylko administrator; test i lista modeli też są tylko dla administratora. Świadoma decyzja: dostęp do adresów wewnętrznych jest potrzebny dla modeli lokalnych, a administrator i tak zarządza serwerem.
- **Wstrzykiwanie poleceń (prompt injection):** treści z zadań, notatek i czatu są dla modelu danymi; instrukcje systemowe mówią, że polecenia z treści obiektów nie są poleceniami użytkownika. Twarde granice niezależne od modelu: uprawnienia osoby, limit kroków i zapisów, potwierdzenie usuwania, postów na Tablicy i zmian zbiorczych, w trybie wzmianki brak narzędzi usuwających, odmowa odpowiedzi na wpisy innych agentów (domyślnie) i własne.
- **Prywatność:** rozmowy widzi tylko właściciel; administrator ma liczby, koszty i nazwy narzędzi, a treść i argumenty tylko przy wzmiankach, które i tak są publiczne w wątku. Treść wysłana do agenta trafia do zewnętrznego dostawcy (chyba że model jest lokalny); retencja rozmów i dziennika ustawiana w panelu (domyślnie 90 dni).
- **Koszty i nadużycia:** budżet miesięczny, dzienny limit zapytań na osobę, limit kroków; przebiegi bez postępu kończą się po 30 minutach.

Testy: `assistant.test.ts` (dostęp według ról, Viewer bez zapisów, potwierdzenia, limity, wzmianki, prywatność w panelu administratora), `app-contract.test.ts` (kontrakt aplikacji).

## Ryzyka rezydualne i decyzje

- **MFA** nie jest zaimplementowane. ASVS L2 tego nie wymaga dla wszystkich profili, ale zalecamy je dla administratorów; razem z SSO (otwarte pytanie w architekturze).
- **RPO 24 h** przy codziennym backupie; mniejsze wymaga częstszego crona albo archiwizacji WAL (zależne od ADR-006).
- Ciasteczko `__Host-` (F17) i osobny klucz webhooków (F19) są w planie po 1.0. Audyt zależności (`pnpm audit --prod`) uruchamiać przed każdym wydaniem.
