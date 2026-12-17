# Lista kontrolna wydania

Dla każdej wersji wysyłanej do App Store (pierwsza: 1.0). Przejdź po kolei; punkt, którego nie da się odhaczyć, wstrzymuje wysyłkę. Materiały do App Store Connect: [app-store/](app-store/README.md). Instancja demo dla recenzenta: `docs/instancja-demo.md` w monorepo.

## 1. Wersja i kompilacja

- [ ] `MARKETING_VERSION` (np. `1.0.0`) i `CURRENT_PROJECT_VERSION` (numer kompilacji, rośnie przy każdym wysłaniu do App Store Connect) podniesione razem w celach `agents-project-ios` i `NotificationService`: rozszerzenie musi mieć tę samą wersję co aplikacja, inaczej App Store Connect odrzuci paczkę.
- [ ] Kontrakt aktualny: `scripts/openapi.sh` na tagu serwera, z którym wydajemy; brak zmian w `openapi.json` albo zmiany przejrzane.
- [ ] Wydanie serwera z minimalną wersją API, której aplikacja wymaga, jest już na produkcji klientów (albo opisane w notatkach do wydania).

## 2. Testy

- [ ] Pakiet: `scripts/test.sh` na iPhonie i iPadzie (`SIM="iPad Pro 13-inch (M5)"`): testy APKit, migawki, budowanie aplikacji.
- [ ] Testy UI w trybie pokazowym na iPhonie i iPadzie: `NavigationTests`, `ScreenTourTests`, `AccessibilityAuditTests`, `PerformanceTests` (build-for-testing, restart symulatora, `test-without-building -collect-test-diagnostics never`).
- [ ] Testy end-to-end z serwerem z monorepo: `scripts/e2e.sh` (Docker, czysta baza z seedu; połączenie linkiem, logowanie, zadanie, propozycja, notatka, push próbny, wylogowanie).
- [ ] Agent AI z prawdziwym serwerem (dostawca z kluczem testowym): ekran zgody z nazwą dostawcy, odpowiedź na żywo, potwierdzenie usunięcia, powrót z tła w trakcie odpowiedzi (wznowienie strumienia), wzmianka w dyskusji projektu, Administracja → Agent AI (zapis ze step-upem, test połączenia, zużycie, zapytania). Na serwerze bez Agenta AI (404) karty Agent nie ma, a Propozycje są w pasku.
- [ ] Ręcznie na telefonie z kompilacją Release: logowanie z App Attest, Face ID, push z akcją z ekranu blokady (tryb prywatny), praca bez sieci i wysłanie kolejki po powrocie.

## 3. Kompilacja Release

- [ ] `xcodebuild archive -scheme agents-project-ios -configuration Release` bez ostrzeżeń o współbieżności i bez kodu `#if DEBUG` w paczce: tryb pokazowy (`-APDemo`), katalog komponentów i `-APPushPreview` istnieją tylko w Debug.
- [ ] Uprawnienia w archiwum (`codesign -d --entitlements - <app>`): `aps-environment = production` (Xcode podmienia przy eksporcie dla App Store) i **`com.apple.developer.devicecheck.appattest-environment = production`** (tego Xcode nie podmienia: plik `agents_project_ios.entitlements` ma `development`, więc Release potrzebuje osobnego pliku uprawnień albo zmiany przed archiwizacją).
- [ ] Profil dystrybucyjny z App Groups (`group.pl.pakumi.agents-project`) i Keychain access group dla aplikacji i rozszerzenia.
- [ ] `ITSAppUsesNonExemptEncryption = false` w `Info.plist` (jest od I0).
- [ ] `PrivacyInfo.xcprivacy` w aplikacji i rozszerzeniu; raport prywatności z archiwum (Organizer → Generate Privacy Report) zgodny z [deklaracją](app-store/prywatnosc-i-zgodnosc.md).

## 4. Serwer i panel administracji

- [ ] Na serwerach, które dostaną aktualizację: identyfikator App Attest `<TEAM_ID>.pl.pakumi.agents-project-ios` w Administracja → Aplikacja mobilna → Zasady; „Wymagaj App Attest” włączamy dopiero, gdy wersja z poświadczeniem jest w App Store.
- [ ] Klucz APNs (.p8) z konta publikującego aplikację, „Wyślij test na mój telefon” z kompilacją z TestFlight (token `production`) przechodzi.
- [ ] **Minimalna wersja aplikacji**: podnosimy dopiero po wydaniu w App Store i tylko wtedy, gdy stara wersja nie działa z serwerem (starsze dostają ekran aktualizacji, a App Store udostępnia nową wersję z opóźnieniem do 24 h).

## 5. TestFlight

- [ ] Wysyłka do App Store Connect (Organizer albo `xcodebuild -exportArchive` z `method = app-store-connect`), przetwarzanie bez ostrzeżeń (ITMS).
- [ ] Test wewnętrzny, potem zewnętrzny (od I6), co najmniej jeden iPhone i jeden iPad.
- [ ] **Aktualizacja z poprzedniej kompilacji**: zainstaluj poprzednią wersję z TestFlight, zaloguj się, zostaw kolejkę zmian bez sieci, zaktualizuj do nowej. Sesja, klucz aplikacji i pamięć podręczna przetrwały (Keychain, SwiftData), kolejka wysłała się po powrocie sieci, push przychodzi dalej. Dla 1.0: aktualizacja z ostatniej kompilacji TestFlight do kandydata na wydanie.

## 6. Materiały do App Store

- [ ] Zrzuty: `scripts/store-screenshots.sh` (iPhone 6,9" i iPad 13"), każdy PNG obejrzany; nic nie zasłania treści, pasek stanu 9:41.
- [ ] Teksty: `scripts/store-texts.sh` bez przekroczeń; „Co nowego” opisuje tę wersję.
- [ ] Polityka prywatności opisuje przekazanie treści dostawcy AI wybranemu przez organizację (Agent AI, [prywatność](app-store/prywatnosc-i-zgodnosc.md)).
- [ ] Adres pomocy i polityki prywatności działają (`<ADRES_POMOCY>`, `<ADRES_POLITYKI_PRYWATNOSCI>`).
- [ ] Prywatność aplikacji, zgodność eksportowa i klasyfikacja wiekowa wypełnione według [app-store/prywatnosc-i-zgodnosc.md](app-store/prywatnosc-i-zgodnosc.md).

## 7. Instancja demo

- [ ] Lista „Przed wysłaniem do recenzji” z `docs/instancja-demo.md` w monorepo odhaczona: serwer odpowiada, ostatni reset OK, minimalna wersja nie blokuje wysyłanej kompilacji.
- [ ] Logowanie na demo z kompilacją z TestFlight: kod QR z załącznika, konto recenzenta samym hasłem (konto pokazowe, bez kodu).
- [ ] Właściciel instancji wpisany w runbooku demo i dostępny w czasie recenzji.

## 8. Recenzja i wydanie

- [ ] App Review Information: konto, notatki, załącznik z kodem QR, kontakt ([notatki-dla-recenzenta.md](app-store/notatki-dla-recenzenta.md)).
- [ ] Wydanie ręczne („Manually release this version”), żeby wydać po sprawdzeniu, że serwery klientów są gotowe.
- [ ] Po zatwierdzeniu: wydanie, tag `ios-v<wersja>` w repozytorium iOS, notatka w `docs/plan-implementacji-ios.html` (stan wdrożenia), monitorowanie awarii w Xcode Organizer i MetricKit przez pierwszy tydzień.
- [ ] Odrzucenie: odpowiedź w Resolution Center, poprawka jako nowa kompilacja z wyższym `CURRENT_PROJECT_VERSION`, ta sama wersja marketingowa.
