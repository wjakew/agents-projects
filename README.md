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
| `scripts/openapi.sh` | odświeża `openapi.json` z serwera w monorepo (`pnpm --filter @ap/api openapi:export`) |
| `scripts/tokens.sh` | generuje kolory (jasne i ciemne) z `apps/web/app/globals.css` |
| `scripts/icons.sh` | generuje ikony SwiftUI z `apps/web/components/icons.tsx` |
| `scripts/test.sh` | testy APKit i budowanie aplikacji w symulatorze (`SIM="iPad Pro 13-inch (M5)"`, `SNAPSHOT_RECORD=1`) |

Pliki `*.generated.swift` i `Colors.xcassets` nie są edytowane ręcznie: zmień źródło w webie i uruchom skrypt.

## Uruchomienie z lokalnym serwerem

1. W monorepo: `pnpm dev` i `pnpm seed:dev`.
2. W webie jako administrator: Administracja → Aplikacja mobilna → nowy klucz aplikacji; okno pokazuje kod QR.
3. W aplikacji: adres `http://localhost:3000` (web przekazuje `/api` do serwera), potem kod QR. Klucza nie wpisuje się ręcznie: pochodzi tylko z kodu (aparat, zdjęcie albo zrzut ekranu z kodem, albo link `agentsproject://connect?…` otwarty aparatem systemowym).
   Symulator nie ma aparatu: zrób zrzut ekranu z kodem i dodaj go do Zdjęć (`xcrun simctl addmedia booted kod.png`).

W wersji Debug przycisk „Katalog” pokazuje kolory, ikony i komponenty do porównania z webem.
