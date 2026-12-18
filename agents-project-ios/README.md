# Agents Project na iPhone i iPad

Natywna aplikacja (SwiftUI, iOS 27) dla serwera Agents Project z monorepo obok (`../apps/api`).
Plan i makiety: `docs/plan-aplikacji-ios.html`, fazy wdrożenia: `docs/plan-implementacji-ios.html`.

## Budowa

- `agents-project-ios.xcodeproj`: cienka aplikacja, cała logika w lokalnym pakiecie `Packages/APKit`.
- Moduły APKit, zależności tylko w dół: `APCore` → `APDesign`, `APSecurity` → `APNetworking` → `APSession` → `APSync` → `APFeatures`. `APPush` (bez SwiftUI) używa też rozszerzenie `NotificationService`.
- Cele w projekcie: aplikacja, rozszerzenie powiadomień i testy UI `agents-project-iosUITests` (współdzielony schemat `agents-project-ios`).
- Klient REST generuje swift-openapi-generator przy budowaniu `APNetworking` z `Sources/APNetworking/openapi.json`, czyli kontraktu aplikacji z serwera (ADR-025).
- Liquid Glass tylko w warstwie nawigacji; treść płaska, w kolorach z tokenów webu.

## Skrypty

| Skrypt | Co robi |
|---|---|
| `scripts/openapi.sh` | odświeża `openapi.json` z serwera w monorepo (`pnpm --filter @ap/api openapi:export`) i zamienia pola „wartość albo null” na postać zrozumiałą dla generatora (`scripts/openapi-nullable.mjs`) |
| `scripts/tokens.sh` | generuje kolory (jasne i ciemne) z `apps/web/app/globals.css` |
| `scripts/icons.sh` | generuje ikony SwiftUI z `apps/web/components/icons.tsx` |
| `scripts/test.sh` | testy APKit i budowanie aplikacji w symulatorze (`SIM="iPad Pro 13-inch (M5)"`, `SNAPSHOT_RECORD=1`) |
| `scripts/e2e.sh` | testy end-to-end przed wydaniem: serwer z monorepo na czystej bazie (osobny projekt Docker Compose `ap-e2e`, porty 54100/55433/56380), konto z losowym hasłem i TOTP, dane z `seed-dev.mjs`, klucz aplikacji, propozycja agenta, test UI `EndToEndTests` (`SIM_ID=<UDID>`), sprawdzenie zapisów na serwerze; `scripts/e2e.sh serve` uruchamia tylko serwer |
| `scripts/store-screenshots.sh` | zrzuty do App Store (iPhone 6,3" i iPad 13") testem `StoreScreenshotTests` do `docs/app-store/screenshots/` |
| `scripts/store-texts.sh` | limity znaków tekstów App Store z `docs/app-store/metadata/pl/` |

Pliki `*.generated.swift` i `Colors.xcassets` nie są edytowane ręcznie: zmień źródło w webie i uruchom skrypt.

## Uruchomienie z lokalnym serwerem

1. W monorepo: `pnpm dev` i `pnpm seed:dev`.
2. W webie jako administrator: Administracja → Aplikacja mobilna → nowy klucz aplikacji; okno pokazuje kod QR.
3. W aplikacji: adres `http://localhost:3000` (web przekazuje `/api` do serwera), potem kod QR. Klucza nie wpisuje się ręcznie: pochodzi tylko z kodu (aparat, zdjęcie albo zrzut ekranu z kodem, albo link `agentsproject://connect?…` otwarty aparatem systemowym).
   Symulator nie ma aparatu: zrób zrzut ekranu z kodem i dodaj go do Zdjęć (`xcrun simctl addmedia booted kod.png`).

4. Logowanie e-mailem i hasłem konta z webu, potem kod z aplikacji uwierzytelniającej. Konto z hasłem tymczasowym albo bez weryfikacji dwuetapowej przechodzi konfigurację w aplikacji.

## Sesja i bezpieczeństwo

- Klucz urządzenia P-256 powstaje przy każdym logowaniu w Secure Enclave; w Keychain leży tylko jego zaszyfrowany uchwyt. Symulator nie ma Secure Enclave, więc tam (i tylko w Debug) klucz jest programowy.
- Każde żądanie ma dowód DPoP (`APSecurity/DPoP.swift`); `iat` uwzględnia różnicę zegara telefonu i serwera, a różnica powyżej 60 s daje ostrzeżenie na ekranie logowania (kody TOTP wtedy nie działają).
- App Attest działa tylko na fizycznym urządzeniu: w symulatorze logowanie przejdzie wyłącznie na serwerze bez `requireAttest`.
- Aktor `Session` odświeża tokeny w jednym miejscu: nowa para trafia do Keychain przed użyciem, a po odmowie refresh tokenu aplikacja sprawdza, czy w Keychain nie ma już nowszej pary.
- `step-up-required` otwiera arkusz z kodem TOTP i ponawia oryginalne żądanie.
- Odwołany klucz aplikacji, wyłączona aplikacja mobilna, za stara wersja i inna instancja pod tym samym adresem mają własne ekrany. Przy innej instancji aplikacja nie wysyła tam tokenów.

W wersji Debug przycisk „Katalog” pokazuje kolory, ikony i komponenty do porównania z webem.

## Synchronizacja i praca bez sieci

- Po starcie i powrocie na pierwszy plan aplikacja pobiera `GET /mobile/bootstrap`, dociąga pominięte zdarzenia z `/events?after=` i słucha `/stream`. W tle strumień jest rozłączony.
- Zadania i projekty są w pamięci podręcznej SwiftData (`ap-cache.store`), więc listy, filtry i tablica działają bez sieci. Wylogowanie i zmiana serwera czyszczą pamięć.
- Bez sieci czekają w kolejce tylko proste zapisy: status, priorytet, osoba, komentarz, podzadanie i oznaczenie jako przeczytane. Każdy wpis ma stały `Idempotency-Key`, więc ponowienie nie tworzy duplikatu.
- Zapisy, które muszą wysłać `null` (odpięcie osoby, usunięcie terminu), idą przez `APIClient.send`, a nie przez wygenerowanego klienta. `send` używa tych samych pośredników: klucza aplikacji, DPoP, idempotencji i błędów.
- Serwer w trybie szkiców odpowiada na zapis `202` z propozycją. Aplikacja pokazuje wtedy komunikat i zostawia poprzednią wartość.

## Testy

- Testy pakietu (Swift Testing, migawki SnapshotTesting): z `Packages/APKit` `xcodebuild test -scheme APKit-Package -destination id=<symulator> -collect-test-diagnostics never`.
- Testy UI (`agents-project-iosUITests`): przegląd ekranów w obu motywach i przy największym tekście, audyt dostępności (`performAccessibilityAudit`, wyjątki z powodem w `Waiver`), nawigacja i wydajność (1000 zadań, tablica z 300 kartami, duży diagram, zimny start). Zrzuty trafiają do katalogu ze zmiennej `TEST_RUNNER_AP_SCREENSHOT_DIR`.
- Najpierw `build-for-testing`, potem ponowne uruchomienie symulatora i `test-without-building -collect-test-diagnostics never`. Bez tej flagi `xcodebuild` po błędzie potrafi czekać kilka minut na diagnostykę. Błąd „Failed to establish communication with the test runner” znika po ponownym uruchomieniu symulatora.

## Tryb pokazowy (tylko Debug)

Argument startu `-APDemo` uruchamia zalogowaną aplikację z danymi w pamięci (prawdziwy `APIClient`, serwer w `URLProtocol` pod adresem `demo.agents-project.invalid`). Nie dotyka Keychain, zapisanego połączenia ani żadnego serwera. Dodatkowo:

- `-APDemoScale small|large|N`: `large` to 1000 zadań, tablica z 300 kartami i diagram ze 160 węzłami,
- `-APDemoRoute <ścieżka z webu>`: ekran na start, np. `/projects/WEB`, `/tasks?task=WEB-1`,
- `-APDemoAppearance dark|light`.

Kod trybu jest w `#if DEBUG`, więc nie trafia do wersji Release.

## iPad

Lista i szczegóły obok siebie (Notatki, Diagramy, Artefakty, agenci), zadanie w inspektorze, polecenia w pasku menu (⌘N, ⌘K, ⇧⌘F, ⌘R, ⌘1–8, ⌘⇧L), obiekty w osobnych oknach i przeciąganie zadań jako adresów w webie. Wszystkie okna dzielą jeden `AppModel` (sesja, synchronizacja, kolejka).

## Prywatność i diagnostyka

- Brak zewnętrznej analityki i śledzenia. `PrivacyInfo.xcprivacy` (aplikacja i rozszerzenie) deklaruje dane konta, treści i identyfikator urządzenia, wszystkie do działania aplikacji, oraz `UserDefaults` (powody `CA92.1` i `1C8F.1` dla grupy aplikacji).
- Raporty MetricKit (awarie, zawieszenia, czas startu) zostają w telefonie (`DiagnosticsCollector`, plik w Application Support, 30 dni). Ekran Więcej → Informacje pokazuje wersję, serwer i urządzenie i pozwala skopiować podsumowanie bez danych osobowych.
- Szyfrowanie tylko standardowe (`ITSAppUsesNonExemptEncryption` = `false`).

## Wydanie

Lista kontrolna: `docs/lista-kontrolna-wydania.md`. Teksty, zrzuty, prywatność i notatki dla recenzenta: `docs/app-store/`.
