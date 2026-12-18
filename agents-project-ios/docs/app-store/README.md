# Materiały do App Store (wersja 1.1)

Wszystko, co trzeba wpisać w App Store Connect przy wydaniu (pierwsze: 1.0, teraz 1.1 z widgetami). Wartości w nawiasach `<…>` uzupełnia właściciel konta Apple Developer przed wysyłką; w repozytorium nie ma sekretów.

| Plik | Pole w App Store Connect |
|---|---|
| `metadata/pl/name.txt` | Nazwa (do 30 znaków) |
| `metadata/pl/subtitle.txt` | Podtytuł (do 30) |
| `metadata/pl/promotional_text.txt` | Tekst promocyjny (do 170, można zmieniać bez nowej wersji) |
| `metadata/pl/description.txt` | Opis (do 4000) |
| `metadata/pl/keywords.txt` | Słowa kluczowe (do 100, po przecinku bez spacji) |
| `metadata/pl/release_notes.txt` | Co nowego w tej wersji |
| `metadata/pl/support_url.txt` | Adres pomocy |
| `metadata/pl/privacy_url.txt` | Adres polityki prywatności |
| [prywatnosc-i-zgodnosc.md](prywatnosc-i-zgodnosc.md) | Prywatność aplikacji, zgodność eksportowa, klasyfikacja wiekowa |
| [notatki-dla-recenzenta.md](notatki-dla-recenzenta.md) | Informacje dla App Review (konto demo, notatki, załącznik) |
| `screenshots/iphone/`, `screenshots/ipad/` | Zrzuty: iPhone 6,3" i iPad 13" |

Układ katalogu `metadata/` odpowiada `fastlane deliver`, gdyby wysyłka miała być kiedyś automatyczna.

## Limity znaków

`scripts/store-texts.sh` liczy znaki Unicode (jak App Store Connect) i kończy się błędem przy przekroczeniu. Stan dla wersji 1.1:

| Pole | Znaki | Limit |
|---|---|---|
| Nazwa | 14 | 30 |
| Podtytuł | 30 | 30 |
| Tekst promocyjny | 140 | 170 |
| Opis | 2888 | 4000 |
| Słowa kluczowe | 93 (97 bajtów UTF-8) | 100 |
| Co nowego | 427 | 4000 |

Słowa kluczowe nie powtarzają słów z nazwy i podtytułu (App Store i tak je indeksuje) i nie zawierają nazw cudzych produktów (np. „Jira”), bo to częsty powód odrzucenia.

## Zrzuty ekranu

`scripts/store-screenshots.sh` buduje testy UI, przełącza symulatory na język polski (data na pasku stanu iPada), ustawia czysty pasek stanu (9:41, pełna bateria, Wi-Fi) i uruchamia `StoreScreenshotTests` w trybie pokazowym na iPhonie 17 albo 18 Pro (6,3", 1206 × 2622, pionowo) i iPadzie Pro 13" (2752 × 2064, poziomo). Dane pokazowe są w `Packages/APKit/Sources/APFeatures/DemoData/`, więc zrzuty wyglądają tak samo przy każdym uruchomieniu (zmieniają się tylko daty, liczone od dnia uruchomienia). Trwa około 10 minut.

```sh
IPHONE_ID=<UDID> IPAD_ID=<UDID> scripts/store-screenshots.sh   # bez zmiennych: pierwszy pasujący symulator
```

| Plik | iPhone | iPad |
|---|---|---|
| `01-moj-dzien.png` | Mój dzień: terminy, propozycje agentów do decyzji | to samo z paskiem bocznym |
| `02-tablica.png` | tablica projektu „Strona internetowa”, kolumna „Do zrobienia” | wszystkie cztery kolumny |
| `03-zadanie.png` | zadanie WEB-1: pola, opis w markdown | Mój dzień z zadaniem WEB-1 w inspektorze |
| `04-propozycje.png` | propozycje agentów oczekujące na decyzję | to samo |
| `05-notatka.png` / `05-diagram.png` | notatka „Plan wdrożenia strony” | diagram „Architektura systemu” z listą diagramów |
| `06-agenci.png` | panel agentów: statystyki, „Wymaga uwagi” | lista agentów i szczegóły „Asystenta kodu” |
| `07-widgety.png` | ekran startowy: duży „Mój dzień”, małe „Projekt” i „Czeka na Ciebie” | bardzo duży „Mój dzień” z „Czeka na Ciebie”, małe „Projekt” i „Zadania” |

Zrzutu `07-widgety` test nie układa sam: widgety trzeba raz dodać ręcznie na ekranie startowym każdego symulatora (najlepiej na osobnej stronie bez ikon; na iPadzie w poziomie). Widget „Projekt” bez konfiguracji pokazuje domyślny projekt z danych pokazowych (WEB). Układ zostaje po restarcie symulatora. Test uruchamia aplikację w trybie pokazowym, żeby odświeżyć dane widgetów, wraca na ekran startowy i szuka strony z widgetami; jeśli ich nie znajdzie, zgłasza błąd.

App Store Connect wymaga zrzutów iPhone'a w karcie „iPhone with Dynamic Island (medium display)” (6,1"/6,3": 1206 × 2622 albo 1179 × 2556) i iPada 13" (2752 × 2064); do pozostałych urządzeń skaluje je sam. Zrzutów 6,9" (1320 × 2868) ta karta nie przyjmuje.

## Strony pomocy i polityki prywatności

Szkice do opublikowania pod adresami z `metadata/pl/support_url.txt` i `privacy_url.txt` (np. GitHub Pages albo strona wydawcy): [strony/polityka-prywatnosci.md](strony/polityka-prywatnosci.md) i [strony/pomoc.md](strony/pomoc.md). Uzupełnij pola w `< >` (wydawca, kontakt, data). Politykę warto przejrzeć z prawnikiem przed publikacją: opisuje faktyczne działanie aplikacji, ale nie jest opinią prawną.
