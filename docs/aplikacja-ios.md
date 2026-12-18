# Aplikacja iOS: integracja z serwerem

Dla zespołu, który buduje natywną aplikację iOS. Decyzje i uzasadnienia: ADR-022 w [architekturze](architektura.html). Pełny kontrakt (schematy, kody błędów, przykłady): `GET /api/v1/mobile/openapi.json` (OpenAPI 3.1, do wygenerowania klienta Swift). Ten dokument opisuje kolejność wywołań i to, czego kontrakt nie mówi wprost.

Zasada ogólna: aplikacja używa **tego samego REST `/api/v1`** co przeglądarka (zadania, notatki, diagramy, artefakty, projekty, komentarze, powiadomienia, `/stream`). Moduł `/mobile` dodaje tylko połączenie, logowanie, sesje, urządzenia i push. Uprawnienia są te same co w przeglądarce; różnice to step-up i DPoP.

## Aplikacja

Natywna aplikacja **Agents Project na iPhone i iPad** istnieje i korzysta z tego kontraktu. Kod jest w osobnym repozytorium `agents-project-ios` (katalog obok monorepo): `README.md` (budowa, skrypty, uruchomienie z lokalnym serwerem), `docs/plan-implementacji-ios.html` (fazy I0–I9 ze stanem wdrożenia), `docs/lista-kontrolna-wydania.md` i `docs/app-store/` (materiały do App Store). Instrukcja dla użytkowników: [podręcznik użytkownika](podrecznik-uzytkownika.md#aplikacja-na-iphone-i-ipad); instancja demo dla recenzji Apple: [instancja-demo.md](instancja-demo.md).

- **Wymagania:** iOS i iPadOS 27, serwer Agents Project 1.0 z włączoną aplikacją mobilną i kluczem aplikacji (Administracja → Aplikacja mobilna). App Attest i push działają tylko na fizycznym urządzeniu.
- **Co obsługuje:** Mój dzień, zadania z filtrami i zapisanymi filtrami, tablice, projekty, komentarze ze wzmiankami, załączniki (zdjęcia, aparat, skaner dokumentów, Pliki), propozycje agentów, powiadomienia (push z akcjami na ekranie blokady), aktywność z cofaniem zmian agentów, kosz, notatki (edycja markdown z podglądem), diagramy (na iPadzie pełne płótno, na iPhonie edycja z menu), artefakty w piaskownicy, konto i bezpieczeństwo (z usunięciem własnego konta, ADR-027), Agent AI (karta Agent, „Zapytaj agenta” przy obiektach, dyskusja projektu, ADR-029) oraz wszystkie panele administracji z webu (użytkownicy, agenci, aplikacja mobilna, poczta, Agent AI).
- **Bez sieci:** odczyt zadań i projektów z pamięci podręcznej; kolejka prostych zapisów (status, priorytet, osoba, komentarz, podzadanie, przeczytane) z `Idempotency-Key`.
- **iPad:** lista i szczegóły obok siebie, wiele okien, przeciąganie zadań, skróty klawiszowe i polecenia w pasku menu.
- **Czego nie ma:** paczki startowej ZIP agenta (składa ją tylko web) i usuwania agentów (API go nie ma, jest zawieszenie).

## 1. Połączenie z serwerem

1. Użytkownik wpisuje adres albo skanuje kod QR `agentsproject://connect?server=…&key=…` (panel **Administracja → Aplikacja mobilna → Klucze**).
2. `GET /mobile/server`: publiczna wizytówka. Sprawdź `service == "agents-project"`, `api.supported` zawiera wersję aplikacji (`v1`), `mobile.enabled`. Zapamiętaj `instanceId`: gdy pod tym samym adresem później odpowie inny `instanceId`, ostrzeż użytkownika i nie wysyłaj tokenów.
3. Porównaj `time` z zegarem telefonu. Różnica powyżej 60 s psuje TOTP i DPoP: pokaż ostrzeżenie przed logowaniem.
4. `POST /mobile/handshake` z kluczem aplikacji: nazwa instancji, zasady (`policy`), `push.available`, `attest.available`, ważność klucza.

Klucz aplikacji (`ap_app_…`) trzymaj w Keychain. Wysyłaj go w `X-App-Key` w **każdym** żądaniu do serwera, także do zwykłego REST i `/stream`. Odpowiedź **401** `/problems/app-key-invalid` oznacza odwołany albo wygasły klucz: poproś o nowy (sesja może działać dalej po jego podaniu, chyba że administrator odwołał też urządzenia).

Każde żądanie ma też `X-App-Version: 1.2.0 (57)` (wersja i build). Poniżej minimalnej wersji serwer zwraca **426** `/problems/app-outdated`: pokaż ekran aktualizacji.

## 2. Klucz urządzenia i DPoP

Przy pierwszym logowaniu wygeneruj klucz P-256 w Secure Enclave (`SecureEnclave.P256.Signing.PrivateKey`, dostęp `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`). Klucz nie opuszcza telefonu i wiąże z nim wszystkie tokeny (RFC 9449).

Dowód DPoP to JWT w nagłówku `DPoP`:

- nagłówek: `{"typ":"dpop+jwt","alg":"ES256","jwk":{"kty":"EC","crv":"P-256","x":"…","y":"…"}}`;
- treść: `jti` (losowy UUID, każdy dowód działa raz), `iat` (sekundy, ±60 s), `htm` (metoda, wielkie litery), `htu` (adres serwera i ścieżka **bez** query, np. `https://pm.firma.pl/api/v1/mobile/auth/refresh`), a przy żądaniach z tokenem także `ath` = base64url(SHA-256(access token));
- podpis ES256 w formacie surowym r‖s (64 bajty), nie DER: `signature.rawRepresentation` w CryptoKit.

DPoP jest obowiązkowy przy logowaniu, `refresh`, `step-up`, `/stream` i operacjach administracyjnych oraz wrażliwych. Najprościej wysyłać go w każdym żądaniu: serwer sprawdza każdy podany dowód, więc musi być poprawny i świeży. Odcisk klucza `jkt` (RFC 7638) jest potrzebny do App Attest.

## 3. App Attest

Gdy `handshake.attest.available`, aplikacja poświadcza klucz przy logowaniu. Przy `policy.requireAttest` bez poświadczenia logowanie się nie uda (**403** `/problems/attestation-required`). Symulator nie ma App Attest; kompilacje z Xcode na telefonie mają środowisko `development` i są przyjmowane.

1. `DCAppAttestService.shared.generateKey()` → `keyId` (base64). Nowy klucz przy każdym logowaniu: serwer odrzuca keyId użyty już przez inne urządzenie.
2. `POST /mobile/attest/challenge` → `challenge` (jednorazowe, 5 minut).
3. `clientDataHash` = SHA-256 z tekstu UTF-8 `"\(challenge).\(jkt)"`, gdzie `jkt` to odcisk klucza DPoP z punktu 2.
4. `attestKey(keyId, clientDataHash:)` → obiekt poświadczenia (CBOR).
5. W `POST /mobile/auth/login` dodaj `"attestation": {"challenge": …, "keyId": …, "attestation": <base64>}`.

Serwer sprawdza łańcuch do Apple App Attestation Root CA, nonce, identyfikator aplikacji (Team ID.Bundle ID z panelu), licznik 0 i środowisko. Poświadczenie wiąże klucz DPoP z oryginalną aplikacją, więc późniejsze żądania nie potrzebują asercji App Attest. Błąd: **403** `/problems/attestation-invalid` z powodem w `detail`; pobierz nowe wyzwanie i spróbuj raz jeszcze, potem pokaż błąd.

## 4. Logowanie

1. `POST /mobile/auth/login`: e-mail, hasło, `device` (`name` np. „iPhone (Anna)”, `model` z `utsname`, `osVersion`, `appVersion`), `dpopJwk` (publiczna część klucza z punktu 2) i opcjonalnie `attestation`.
2. Odpowiedź `totp_required` z `mfaTicket` (5 minut): ekran kodu z aplikacji uwierzytelniającej. `POST /mobile/auth/login/totp` z `mfaTicket` i `code` albo `recoveryCode`, podpisane **tym samym** kluczem DPoP.
3. Odpowiedź `ok`: `accessToken` (15 minut), `refreshToken`, `device.id`. Odpowiedź `setup_required`: konto ma hasło tymczasowe albo brak TOTP; tokeny działają tylko na `/auth/setup/password` i `/auth/totp/*`. Przeprowadź konfigurację w aplikacji i zaloguj się ponownie.

Złe hasło, blokada konta i limity prób działają jak w przeglądarce.

## 5. Sesja

- **Access token**: `Authorization: Bearer ap_mat_…`, 15 minut. Po **401** `/problems/session-expired` odśwież raz i powtórz żądanie.
- **Refresh**: `POST /mobile/auth/refresh` z `refreshToken` i DPoP. Każde odświeżenie zwraca **nową parę**; stary refresh token przestaje działać. Zapisz nową parę w Keychain **przed** użyciem access tokenu. Odświeżaj w jednym miejscu (aktor/kolejka), żeby dwa wątki nie zużyły tego samego tokenu.
- Ponowienie tego samego refresh tokenu w ciągu 30 s (zerwane połączenie) dostaje odmowę bez wylogowania: odczytaj nową parę z Keychain, jeśli zdążyła się zapisać, inaczej zaloguj ponownie. Po 30 s ponowne użycie kończy sesję urządzenia (wykrycie kradzieży).
- Sesja kończy się po `policy.idleDays` bez otwarcia aplikacji i najpóźniej po `policy.maxDays` od logowania. `refreshExpiresAt` i `sessionExpiresAt` mówią, kiedy.
- `policy.requireBiometric`: przy otwarciu aplikacji wymagaj Face ID / kodu telefonu (`LAContext`), zanim pokażesz dane.
- **Wylogowanie**: `POST /mobile/auth/logout`, potem usuń tokeny i klucz z Keychain.
- **Usunięcie konta** (ADR-027): `POST /auth/account/delete` z DPoP, w treści `password` i (przy TOTP, poza kontem pokazowym) `code` albo `recoveryCode`. Odpowiedź 204: usuń tokeny i klucz jak przy wylogowaniu i pokaż logowanie. 409: ostatni administrator.

## 6. Step-up

Operacje wrażliwe (zmiana hasła, wylogowanie innego urządzenia, każda zmiana w administracji) wymagają kodu TOTP z ostatnich 10 minut. Odpowiedź **401** `/problems/step-up-required`: pokaż pole kodu, wyślij `POST /mobile/auth/step-up` z `code` (DPoP) i powtórz oryginalne żądanie. `validUntil` mówi, do kiedy kolejne operacje przejdą bez pytania.

## 7. Dane i czas rzeczywisty

- `GET /mobile/bootstrap` po starcie: `me`, bieżące urządzenie, liczba nieprzeczytanych powiadomień i propozycji, zasady, `lastEventSeq`.
- Na pierwszym planie: `GET /stream` (SSE, z kluczem aplikacji, tokenem i DPoP) od `Last-Event-ID: <lastEventSeq>`. Po powrocie z tła i zerwaniu połączenia: `GET /events?after=<ostatni seq>`, potem znów `/stream`.
- Zapisy: nagłówek `Idempotency-Key` (UUID na operację) pozwala bezpiecznie ponowić żądanie po zerwanym połączeniu.
- Każda zmiana z aplikacji trafia do audytu z `via: "mobile"`, `deviceId` i `appVersion`.

### Agent AI (ADR-029)

- `GET /assistant` decyduje o karcie **Agent**: bez niej (404 na starszym serwerze, `available: false`, rola bez dostępu) aplikacja jej nie pokazuje, a Propozycje zostają w pasku kart. Z nią pasek na iPhonie to Mój dzień · Zadania · Agent · Czat · Więcej, a Propozycje przechodzą do Więcej (odznaka na Więcej).
- Przed pierwszą wiadomością ekran zgody nazywa dostawcę modelu (`provider` ze statusu). Zgoda jest zapisana w telefonie osobno dla każdego serwera (`agent.consent.<host>`).
- Rozmowa: `POST /assistant/conversations` (pierwsza wiadomość, opcjonalnie `context` obiektu, z którego ją otwarto) albo `POST …/{id}/messages` zwraca `202` z przebiegiem; postęp na żywo z `GET /assistant/runs/{id}/stream` (SSE, DPoP). Strumień działa tylko na ekranie rozmowy; po powrocie z tła albo zerwaniu aplikacja wznawia od ostatniego numeru zdarzenia (`Last-Event-ID` / `?after=`), a gdy przebieg już się skończył, wczytuje rozmowę. Nie ma osobnych powiadomień push dla rozmów.
- Potwierdzenia (usuwanie, posty na Tablicy, większe zmiany): `POST /assistant/runs/{id}/confirm`, potem dalszy ciąg w nowym połączeniu strumienia. `409` przy wysłaniu oznacza, że poprzedni przebieg jeszcze trwa albo czeka na decyzję.
- Wzmianki `@Agent AI` w komentarzach (zadania, notatki, diagramy, dyskusja projektu `/projects/{key}/comments`) i na czacie: agent jest w podpowiedziach `@` (`/principals/search`), odpowiada komentarzem w tym samym miejscu. Zmiany agenta w Aktywności mają dopisek „na prośbę …” z `data.onBehalfOf` (nazwa z `GET /principals`).
- Administracja → Agent AI: ustawienia (`GET/PUT /admin/assistant/settings`, klucz wysyłany raz i nigdy nie zapisywany w telefonie), test połączenia i lista modeli (`POST …/test`, `…/models`), zużycie (`GET …/usage`) i dziennik zapytań (`GET …/runs`). Zapisy i testy wymagają step-upu jak inne panele administracji.

### Widgety (ADR-030)

- Widgety nie łączą się z serwerem. Aplikacja zapisuje migawkę (Mój dzień, skrzynka, liczniki) i treść skonfigurowanych widgetów w grupie aplikacji po synchronizacji, po zmianie danych z SSE i w `BGAppRefreshTask` (najwcześniej co 30 min). Przy `policy.requireBiometric` treść jest oznaczona jako prywatna i znika na zablokowanym telefonie.
- Działania z widgetu (odhaczenie zadania, przeczytane, decyzja o propozycji) czekają w grupie aplikacji; aplikacja wysyła je zwykłymi zapisami (`PATCH /tasks/{key}`, akcje powiadomień, akceptacja i odrzucenie propozycji) z `Idempotency-Key` równym identyfikatorowi działania, więc ponowienie nie tworzy duplikatu.
- Rozszerzenie powiadomień przepisuje `aps.badge` do licznika nieprzeczytanych w widgetach.

## 8. Powiadomienia push

Gdy `handshake.push.available`, poproś o zgodę (`UNUserNotificationCenter`), zarejestruj się w APNs i wyślij token: `PUT /mobile/devices/current/push` z `token` (hex) i `environment` (`sandbox` dla Xcode/TestFlight z certyfikatem deweloperskim, `production` dla App Store i TestFlight). Po zmianie tokenu wyślij go ponownie. Wyłączenie: `DELETE /mobile/devices/current/push`.

Treść push zależy od zasad (`policy.pushContentMode`):

- **private** (domyślnie): Apple widzi tylko „Agents Project / Nowe powiadomienie”. W Notification Service Extension pobierz treść: `GET /mobile/push/{pushId}` z kluczem aplikacji i access tokenem (współdzielone przez Keychain access group). Rozszerzenie nie odświeża tokenów: przy 401 zostaw tekst ogólny, odświeżanie robi tylko aplikacja, żeby oba procesy nie zużyły tego samego refresh tokenu. Odpowiedź: `title`, `body`, `objectKey`, `path`. **404** = powiadomienie starsze niż 24 h albo obiekt niedostępny: zostaw tekst ogólny.
- **title** / **full**: tytuł albo tytuł i treść są już w `aps.alert`; `path` w payloadzie.

Payload zawsze ma `pushId`, `notificationId`, `type`; `aps.badge` to liczba nieprzeczytanych, `aps.thread-id` grupuje powiadomienia. Godziny ciszy urządzenia (`PATCH /mobile/devices/current/preferences`, `quietHours` w strefie telefonu) dają `interruption-level: passive` bez dźwięku; tam też `pushTypes` (lista typów, które mają przychodzić).

Kategorie (`aps.category`) do zarejestrowania jako `UNNotificationCategory`:

| Kategoria | Kiedy | Akcje |
|---|---|---|
| `AP_PROPOSAL` | propozycja agenta | Zaakceptuj, Odrzuć, Przeczytane |
| `AP_REPLY` | wzmianka, przypisanie, komentarz w zadaniu, notatce, diagramie | Odpowiedz (pole tekstowe), Przeczytane |
| `AP_READ` | pozostałe | Przeczytane |

Akcja: `POST /mobile/notifications/{notificationId}/actions` z `{"action":"read"}`, `{"action":"reply","body":"…"}`, `{"action":"accept"}` albo `{"action":"reject"}`. Każda oznacza powiadomienie jako przeczytane. Akceptacja i odpowiedź podlegają tym samym uprawnieniom co w przeglądarce.

## 9. Bezpieczeństwo po stronie aplikacji

- Tokeny, klucz aplikacji i klucz DPoP tylko w Keychain z `…ThisDeviceOnly`: nie przechodzą do kopii zapasowej ani na nowy telefon (tam trzeba zalogować się od nowa).
- `policy.pinnedSpki`: gdy niepusta, połączenie TLS musi mieć certyfikat z kluczem publicznym o jednym z tych skrótów SHA-256 (`URLSessionDelegate`). Lista przychodzi w handshake i bootstrap; zapamiętaj ją i stosuj od kolejnego połączenia.
- Nie loguj tokenów, kluczy ani treści powiadomień. W zrzutach ekranu aplikacji przełączanej w tło zasłaniaj treść, gdy `requireBiometric`.
- Zablokowanie konta, zmiana hasła w przeglądarce, wylogowanie zdalne i odwołanie klucza z `revokeDevices` kończą sesję od razu: aplikacja dostaje **401** `/problems/session-expired` także przy refresh. Wtedy usuń tokeny i pokaż logowanie.

## 10. Błędy

Wszystkie błędy to `application/problem+json` (RFC 9457) z `detail` po polsku, gotowym do pokazania. Działanie aplikacji wybieraj po `type`:

| Typ | Status | Co zrobić |
|---|---|---|
| `/problems/app-key-invalid` | 401 | poproś o nowy klucz aplikacji |
| `/problems/session-expired` | 401 | odśwież tokeny; gdy refresh też to zwróci, logowanie |
| `/problems/dpop-invalid` | 401 | błąd klienta (klucz, `htu`, zegar); nie ponawiaj w pętli |
| `/problems/step-up-required` | 401 | kod TOTP, `POST /mobile/auth/step-up`, powtórz |
| `/problems/mobile-disabled` | 403 | administrator wyłączył aplikację mobilną |
| `/problems/attestation-required` | 403 | App Attest wymagany (symulator, stare urządzenie) |
| `/problems/attestation-invalid` | 403 | nowe wyzwanie i ponowna próba, potem błąd |
| `/problems/mobile-only` | 400 | endpoint tylko dla aplikacji |
| `/problems/app-outdated` | 426 | ekran aktualizacji |
| inne | 4xx | pokaż `detail`; przy 400 `errors[].path` wskazuje pole formularza |

Przy 429 (limit żądań) odczekaj i spróbuj ponownie z rosnącą przerwą.
