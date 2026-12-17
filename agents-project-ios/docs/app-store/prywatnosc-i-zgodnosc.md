# Prywatność, zgodność eksportowa i klasyfikacja wiekowa

Odpowiedzi do App Store Connect dla wersji 1.0. Opierają się na tym, co aplikacja faktycznie robi; przy każdej zmianie, która wysyła nowe dane poza telefon, trzeba je przejrzeć.

## Jak aplikacja obchodzi się z danymi

- Aplikacja rozmawia **tylko z serwerem Agents Project**, którego adres podaje użytkownik (kod QR albo link od administratora organizacji). Nie ma serwera wydawcy, reklam, zewnętrznej analityki ani SDK firm trzecich (zależności: tylko pakiety Apple).
- Na serwer trafia to, co użytkownik robi w aplikacji: logowanie (e-mail, hasło, kod TOTP), treści (zadania, komentarze, notatki, diagramy, załączniki), dane urządzenia potrzebne do sesji (nazwa, model, wersja systemu i aplikacji, klucz publiczny DPoP, token APNs po zgodzie na powiadomienia).
- **Agent AI** (jeśli organizacja go włączyła): wiadomości do agenta i dane potrzebne do odpowiedzi wysyła do dostawcy modelu (Claude, OpenAI albo DeepSeek) **serwer organizacji**, z kluczem administratora; aplikacja nie łączy się z dostawcą sama. Przed pierwszą wiadomością aplikacja pokazuje ekran zgody z nazwą dostawcy. To nie zmienia deklaracji App Privacy (treści użytkownika i tak trafiają na serwer organizacji, wydawca nie ma do nich dostępu), ale opis musi znaleźć się w polityce prywatności (`<ADRES_POLITYKI_PRYWATNOSCI>`): przekazanie treści dostawcy AI wybranemu przez organizację, tylko po włączeniu funkcji i zgodzie użytkownika (wytyczna 5.1.2(i)).
- Powiadomienia push wysyła serwer organizacji przez APNs. Domyślnie (tryb prywatny) Apple widzi tylko „Agents Project / Nowe powiadomienie”, a treść rozszerzenie pobiera z serwera.
- Diagnostyka: MetricKit (awarie, zawieszenia, czas startu) zostaje w telefonie. Użytkownik może ją skopiować z ekranu „Informacje” i przekazać sam; kopia nie zawiera danych osobowych.
- Pamięć podręczna (SwiftData) i kolejka zmian są tylko w telefonie i znikają po wylogowaniu. Tokeny i klucze są w Keychain z `ThisDeviceOnly`.

**Usunięcie konta:** Konto → Usuń konto (na iPadzie: pasek boczny → Ustawienia → Konto). Potwierdzenie hasłem i kodem; serwer od razu anonimizuje konto i usuwa dane osobowe (e-mail, nazwę, hasło, TOTP, sesje, urządzenia z tokenami push, powiadomienia). Treści w projektach zostają jako dane organizacji, podpisane „Usunięty użytkownik” (ADR-027 w monorepo). Ten opis pasuje też do polityki prywatności (`<ADRES_POLITYKI_PRYWATNOSCI>`).

## Prywatność aplikacji (App Privacy)

**Czy Ty lub Twoi partnerzy zbieracie dane z tej aplikacji?** Tak.

| Typ danych (App Store Connect) | Zbierane | Powiązane z użytkownikiem | Śledzenie | Cel |
|---|---|---|---|---|
| Dane kontaktowe → Imię i nazwisko | tak | tak | nie | Funkcje aplikacji |
| Dane kontaktowe → Adres e-mail | tak | tak | nie | Funkcje aplikacji |
| Treści użytkownika → Zdjęcia lub filmy (załączniki) | tak | tak | nie | Funkcje aplikacji |
| Treści użytkownika → Inne treści użytkownika (zadania, komentarze, notatki, diagramy, pliki) | tak | tak | nie | Funkcje aplikacji |
| Identyfikatory → Identyfikator użytkownika (konto na serwerze) | tak | tak | nie | Funkcje aplikacji |

Nie deklarujemy:

- **Diagnostyka**: MetricKit nie wysyła niczego poza telefon; ręczne skopiowanie raportu przez użytkownika nie jest zbieraniem danych w rozumieniu Apple.
- **Identyfikatory urządzenia**: aplikacja nie używa IDFA ani IDFV; token APNs i klucz DPoP służą tylko do dostarczenia powiadomień i powiązania sesji, nie identyfikują urządzenia poza serwerem organizacji.
- **Dane o użyciu, lokalizacja, kontakty, zdrowie, finanse, historia przeglądania, wyszukiwania**: nie są zbierane.

**Śledzenie (App Tracking Transparency):** nie. Aplikacja nie łączy danych z danymi innych firm i nie pyta o zgodę ATT.

Uwaga dla właściciela: serwer prowadzi organizacja użytkownika, nie wydawca aplikacji. Część aplikacji tego typu deklaruje „Dane nie są zbierane”, bo wydawca nie ma do nich dostępu. Powyższa, ostrożniejsza deklaracja jest zgodna z planem I9 i nie wymaga dodatkowych wyjaśnień w recenzji. Jeśli wydawca prowadzi też serwery dla klientów (hosting), ta deklaracja jest wymagana.

**Polityka prywatności:** `<ADRES_POLITYKI_PRYWATNOSCI>`. Musi opisać powyższe dane, to, że administratorem danych na serwerze jest organizacja użytkownika, oraz kontakt do wydawcy aplikacji.

### Manifest prywatności

`PrivacyInfo.xcprivacy` w celu aplikacji i rozszerzenia powiadomień: `NSPrivacyTracking = false`, brak domen śledzących, typy danych jak w tabeli wyżej oraz powody użycia API z listy Apple (co najmniej `UserDefaults`: `CA92.1`, czas pliku: `C617.1`, jeśli używany). Sprawdź przed wysyłką, czy manifest jest w paczce: Xcode → Product → Archive → Generate Privacy Report.

## Zgodność eksportowa (szyfrowanie)

- `Info.plist`: `ITSAppUsesNonExemptEncryption = false`, więc App Store Connect nie pyta przy każdej kompilacji.
- Aplikacja używa tylko szyfrowania wbudowanego w system: HTTPS przez `URLSession` (TLS), CryptoKit i Secure Enclave do podpisów DPoP (ES256, uwierzytelnianie), Keychain. Nie ma własnych algorytmów ani szyfrowania danych użytkownika poza systemowym.
- Odpowiedzi w App Store Connect: „Czy aplikacja używa szyfrowania?” → **Tak**; „Czy kwalifikuje się do zwolnienia?” → **Tak**: tylko standardowe szyfrowanie systemu operacyjnego i szyfrowanie do uwierzytelniania (kategoria 5, część 2, uwaga 3 / §740.17(b)(1) EAR). Dokumentacja CCATS i coroczny raport nie są potrzebne.
- Dystrybucja we Francji: przy samym szyfrowaniu systemowym nie trzeba deklaracji ANSSI.

## Klasyfikacja wiekowa

Kwestionariusz App Store Connect (wersja z 2025 r.):

| Pytanie | Odpowiedź | Uzasadnienie |
|---|---|---|
| Kontrola rodzicielska, weryfikacja wieku | Nie | brak |
| Nieograniczony dostęp do internetu | Nie | Artefakty HTML działają w piaskownicy bez sieci; link „Otwórz w Safari” przechodzi do Safari |
| Treści tworzone przez użytkowników | Nie | Treści widzą tylko konta jednej organizacji założone przez administratora; nie ma publicznych profili ani wyszukiwania obcych osób |
| Wiadomości i czat | Nie | Komentarze pod zadaniami w zamkniętym zespole, bez rozmów z nieznajomymi |
| Reklamy | Nie | brak |
| Przemoc, treści dla dorosłych, hazard, alkohol, narkotyki, wulgaryzmy, horror, tematy medyczne | Brak | brak |
| Konkursy, gry losowe | Nie | brak |

Oczekiwana klasyfikacja: **4+**. Jeśli App Review uzna komentarze za czat, zmień odpowiedź na „Tak”; zwykle podnosi to klasyfikację do 13+ i wymaga sposobu zgłaszania treści (w aplikacji robi to administrator organizacji: blokada konta, usunięcie komentarza).

## Kategoria i ceny

- Kategoria główna: **Produktywność** (`LSApplicationCategoryType = public.app-category.productivity`), dodatkowa: **Biznes**.
- Cena: bezpłatna, bez zakupów w aplikacji.
- Dostępność: `<KRAJE>` (domyślnie wszystkie); język opisu: polski.
- Prawa autorskie: `<ROK> <WŁAŚCICIEL>`.
