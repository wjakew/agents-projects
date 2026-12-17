# Agents Project na iPhone i iPad

Natywna aplikacja (SwiftUI, iOS 27) dla serwera Agents Project z monorepo obok (`../apps/api`).
Plan i makiety: `docs/plan-aplikacji-ios.html`, fazy wdrożenia: `docs/plan-implementacji-ios.html`.

## Budowa

- `agents-project-ios.xcodeproj`: cienka aplikacja, cała logika w lokalnym pakiecie `Packages/APKit`.
- Moduły APKit, zależności tylko w dół: `APCore` → `APDesign`, `APSecurity` → `APNetworking` → `APSession` → `APSync` → `APFeatures`.
- Klient REST generuje swift-openapi-generator przy budowaniu `APNetworking` z `Sources/APNetworking/openapi.json`, czyli kontraktu aplikacji z serwera (ADR-025).
- Liquid Glass tylko w warstwie nawigacji; treść płaska, w kolorach z tokenów webu.

## Skrypty

| Skrypt | Co robi |
|---|---|
| `scripts/openapi.sh` | odświeża `openapi.json` z serwera w monorepo (`pnpm --filter @ap/api openapi:export`) i zamienia pola „wartość albo null” na postać zrozumiałą dla generatora (`scripts/openapi-nullable.mjs`) |
| `scripts/tokens.sh` | generuje kolory (jasne i ciemne) z `apps/web/app/globals.css` |
| `scripts/icons.sh` | generuje ikony SwiftUI z `apps/web/components/icons.tsx` |
| `scripts/test.sh` | testy APKit i budowanie aplikacji w symulatorze (`SIM="iPad Pro 13-inch (M5)"`, `SNAPSHOT_RECORD=1`) |
| `scripts/store-screenshots.sh` | zrzuty do App Store (iPhone 6,9" i iPad 13") testem `StoreScreenshotTests` do `docs/app-store/screenshots/` |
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

## Wydanie

Lista kontrolna: `docs/lista-kontrolna-wydania.md`. Teksty, zrzuty, prywatność i notatki dla recenzenta: `docs/app-store/`.
