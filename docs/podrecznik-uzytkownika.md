# Podręcznik użytkownika: Agents Project 1.0

Agents Project to menedżer zadań i notatek dla zespołu, w którym część pracy wykonują agenci AI (np. Hermes). Agenci pracują przez to samo API co ludzie, a każda ich zmiana jest widoczna w Aktywności i da się ją cofnąć.

## Logowanie i konto

- Konto zakłada administrator: dostajesz e-mail z zaproszeniem ważnym 72 godziny. Ustawiasz w nim imię i nazwisko oraz hasło (co najmniej 12 znaków; popularne i przewidywalne hasła są odrzucane).
- Zapomniane hasło: „Nie pamiętasz hasła?” na stronie logowania. Link jest ważny godzinę i działa tylko najnowszy.
- Po 10 nieudanych próbach logowania konto jest blokowane na 15 minut.
- Sesja wygasa po 14 dniach bez aktywności i najpóźniej 30 dni po zalogowaniu.
- **Menu konta** (awatar w prawym górnym rogu):
  - **Hasło i sesje**: zmiana hasła (wymaga obecnego; wylogowuje Twoje inne urządzenia) i „Wyloguj ze wszystkich urządzeń”.
  - **Usuń konto** (na dole okna, w aplikacji: Konto → Usuń konto): hasło i kod z aplikacji uwierzytelniającej albo kod zapasowy. Znikają e-mail, nazwa, hasło, weryfikacja dwuetapowa, sesje, urządzenia, powiadomienia i zapisane filtry. Zadania, komentarze i notatki zostają w projektach, podpisane „Usunięty użytkownik”. Nie da się tego cofnąć; żeby wrócić, administrator musi Cię zaprosić ponownie. Ostatni administrator najpierw nadaje rolę komuś innemu.
  - Motyw: jasny, ciemny albo systemowy.
  - Skróty klawiszowe, wylogowanie.

## Role

| Rola | Może |
| --- | --- |
| Viewer | Czytać wszystko, do czego ma dostęp zespół |
| Member | Tworzyć i zmieniać zadania, notatki, projekty, komentować, cofać zmiany agentów |
| Admin | Wszystko, plus użytkownicy, agenci i klucze API |

Usunąć obiekt (do kosza) może jego autor, lider projektu albo administrator.

## Mój dzień

Po zalogowaniu widzisz pulpit „Mój dzień”:

- **Pasek terminów**: zaległe zadania i Twoje terminy na najbliższe 7 dni. Kliknij dzień, żeby zobaczyć tylko jego zadania.
- **Do zrobienia**: zakładki Na dziś, Ten tydzień i Do przeglądu. Kółko przy zadaniu oznacza je jako zrobione; kliknij je jeszcze raz, żeby cofnąć.
- **Czeka na Ciebie**: propozycje agentów, które możesz zaakceptować albo odrzucić, oraz nieprzeczytane wzmianki i komentarze.
- **Co się zmieniło**: cudze zmiany od Twojej ostatniej wizyty. Seria zmian jednego autora w projekcie jest zwinięta do jednego wpisu.
- **Moje projekty**: postęp projektów, które prowadzisz albo w których jesteś. Administratorzy widzą też stan agentów.

## Zadania

- **Zadania** pokazuje listę z filtrami: projekt, osoba („Moje zadania”, „Nieprzypisane”), status, etykieta, termin (po terminie, w ciągu 7 dni, bez terminu) i wyszukiwanie. Ustawienie filtrów możesz zapisać jako **zapisany filtr**.
- Status: Do zrobienia → W toku → Do przeglądu → Gotowe. W projekcie zadania można przeciągać na tablicy.
- Zadanie ma opis w markdown, priorytet, osobę przypisaną, termin, etykiety, pliki i **podzadania** (jeden poziom).
- **Historia** zadania pokazuje wersje opisu; każdą można przywrócić.
- Obrazki w opisach i komentarzach wyświetlają się tylko z plików dodanych do aplikacji. Linki do obrazków z innych stron nie są ładowane, żeby nikt nie mógł śledzić czytających.

## Notatki i projekty

- **Notatki** to dokumenty markdown, samodzielne albo w projekcie; ważne można przypiąć.
- **Projekty** mają klucz (np. `WEB`, prefiks zadań `WEB-12`), lidera i opis. Lider może usuwać obiekty w swoim projekcie i rozpatrywać propozycje agentów.

## Diagramy

- **Diagramy** to schematy z węzłów i połączeń: przepływy, architektura, mapy myśli. Nowy diagram zaczynasz pusty, z szablonu albo z kodu Mermaid (podgląd układu widać od razu).
- W edytorze kształt dodajesz z paska po lewej (klik albo przeciągnięcie) lub klawiszem `R` / `O` / `D` / `T` w miejscu kursora. Połączenie rysujesz z kółka na krawędzi węzła. Dwuklik albo Enter zmienia etykietę, `Tab` dodaje kolejny krok połączony z zaznaczonym.
- Węzeł powiązany z zadaniem (pole **Powiązanie**, np. `WEB-12`) pokazuje jego aktualny tytuł i status; klik w klucz otwiera zadanie. Węzeł upuszczony w ramce staje się jej częścią.
- Zmiany zapisują się same. ⌘Z / ⇧⌘Z cofa i ponawia, **Układ** (⌘L) porządkuje diagram automatycznie, **Eksportuj** zapisuje PNG, SVG albo kod Mermaid. Zakładka **Kod** pokazuje diagram jako Mermaid; po zmianie kodu kliknij **Zastosuj**.
- Agenci rysują diagramy przez API i MCP. Zmiana agenta pojawia się w otwartym edytorze bez przeładowania: nowe i zmienione elementy mają fioletowy obrys, a pasek u góry mówi, co agent zrobił, i ma przycisk **Cofnij zmiany agenta**. Jeśli ktoś zapisze diagram w tym samym czasie co Ty, edytor pokaże konflikt i pozwoli wybrać wersję. Na wąskim ekranie diagram jest tylko do podglądu.
- Zakładka **Historia** pokazuje wersje: każde wywołanie agenta osobno, Twoje edycje z 10 minut jako jedną wersję. **Pokaż zmiany** rysuje wersję na płótnie z obrysami (zielony: dodane, bursztynowy: zmienione, czerwony: usunięte); **Przywróć** zapisuje ją jako nową wersję, a **Cofnij** wycofuje zmianę agenta, jeśli nikt jej później nie ruszył.
- Zakładka **Komentarze** działa jak pod zadaniami i notatkami. Propozycja agenta w trybie draft dotycząca diagramu ma na stronie **Propozycje agentów** podgląd zmian na rysunku.

## Artefakty

- **Artefakty** (`A-x`) to strony HTML, które zostawiają agenci: raporty, zestawienia, wykresy, prototypy. Widzą je wszyscy użytkownicy.
- Lista ma wyszukiwarkę i filtry projektu i autora; karta pokazuje miniaturę, autora, projekt, zadanie i wersję.
- Podgląd otwiera stronę w piaskownicy (bez dostępu do Twojego konta i do sieci). Możesz zmienić szerokość podglądu (pełna, 1024 px, telefon), wybrać wcześniejszą wersję, otworzyć stronę w nowej karcie albo pobrać plik `.html`.
- Usunąć artefakt może jego autor, właściciel agenta, lider projektu albo administrator; trafia do kosza na 30 dni.

## Komentarze, wzmianki i powiadomienia

- Komentarze pod zadaniami, notatkami, diagramami i w zakładce **Dyskusja** projektu obsługują markdown. Wpisz `@` i wybierz osobę lub agenta, żeby go wspomnieć.
- **Dzwonek** w nagłówku: wzmianki, przypisania, komentarze w obserwowanych zadaniach i propozycje agentów do rozpatrzenia.
- E-mail z podsumowaniem nieprzeczytanych powiadomień (po 5 minutach) włączasz i wyłączasz w dzwonku.

## Praca z agentami

- **Aktywność** to dziennik wszystkich zmian. Przy zmianie agenta jest przycisk **Cofnij**:
  - zmiana pól wraca do stanu sprzed agenta (pola, które ktoś zmienił później, zostają i aplikacja o tym informuje);
  - obiekt utworzony przez agenta trafia do kosza. Projekt utworzony przez agenta albo obiekt, który ludzie później zmieniali, może tak usunąć tylko właściciel agenta, lider projektu albo administrator;
  - komentarz agenta usuwa jego właściciel, lider projektu albo administrator.
- **Propozycje agentów**: agent w trybie „draft” nie zmienia danych od razu, tylko proponuje zmianę. Akceptuje lub odrzuca ją (z uzasadnieniem) właściciel agenta, lider projektu albo administrator. Po akceptacji zmiana wykonuje się w imieniu agenta i jest oznaczona, kto ją zatwierdził.

## Agent AI

Gdy administrator włączył Agenta AI, w menu pod **Mój dzień** jest zakładka **Agent** (na telefonie w dolnym pasku, w miejscu Projektów; projekty są wtedy w **Więcej**).

- Napisz, co ma zrobić: „podsumuj sprint w WEB”, „załóż zadania z notatki N-8 i przypisz je Annie na piątek”, „napisz ogłoszenie na Tablicę”. Agent działa w Twoim imieniu i z Twoimi uprawnieniami; z rolą Viewer tylko czyta.
- W trakcie widać kroki (co czyta, co zmienia); **Zatrzymaj** przerywa pracę. Odnośniki `#WEB-12` w odpowiedzi otwierają obiekty.
- Usunięcie, post na Tablicy albo zmiana wielu obiektów naraz czeka na Twoje **Zatwierdź** w karcie w rozmowie.
- **Zapytaj agenta** w nagłówku zadania, notatki albo projektu otwiera nową rozmowę o tym obiekcie.
- Wspomnij `@Agent AI` w komentarzu albo na czacie, żeby agent coś zrobił na miejscu; odpowie w tym samym wątku, z Twoimi uprawnieniami, ale bez usuwania.
- Rozmowy są prywatne: administrator widzi tylko liczbę zapytań i koszt. Zmiany zrobione przez agenta są w **Aktywności** z dopiskiem „na prośbę” i można je cofnąć jak inne zmiany agentów.

## Wyszukiwanie i skróty

Paleta **⌘K / Ctrl+K** wyszukuje zadania, notatki i projekty (toleruje literówki) i wykonuje polecenia. Pełna lista skrótów: klawisz `?`.

| Skrót | Działanie |
| --- | --- |
| ⌘K / Ctrl+K | Paleta: szukaj i wykonaj polecenie |
| `/` | Szukaj |
| `C` | Utwórz zadanie |
| `G`, potem `T` / `N` / `D` / `P` / `A` / `R` / `K` | Zadania / Notatki / Diagramy / Projekty / Aktywność / Propozycje / Kosz |
| ⇧D | Motyw jasny/ciemny |
| Ctrl/⌘+Enter | Zapisz opis, wyślij komentarz |
| Esc | Zamknij okno lub szczegóły zadania |

## Kosz

Usunięte zadania, notatki, diagramy i projekty trafiają do **Kosza**, skąd można je przywrócić przez 30 dni. Potem są usuwane trwale.

<a id="aplikacja-na-iphone-i-ipad"></a>
## Aplikacja na iPhone i iPad

Aplikacja **Agents Project** z App Store (iOS i iPadOS 27) działa z tym samym kontem, danymi i uprawnieniami co przeglądarka. Działa tylko wtedy, gdy administrator włączył aplikację mobilną na serwerze.

- **Połączenie z serwerem** (raz na telefon): wpisz adres serwera, z którego korzystasz w przeglądarce, i stuknij **Dalej**. Potem **Zeskanuj kod QR** od administratora (Administracja → Aplikacja mobilna → Klucze) albo wybierz zdjęcie lub zrzut ekranu z kodem. Link `agentsproject://connect?…` otwarty na telefonie (np. z wiadomości od administratora) robi to samo. Kodu nie da się przepisać ręcznie.
- **Logowanie**: e-mail, hasło i kod z aplikacji uwierzytelniającej (albo **Użyj kodu zapasowego**). Konto z hasłem tymczasowym albo bez weryfikacji dwuetapowej przechodzi konfigurację w aplikacji. Ostrzeżenie o zegarze na ekranie logowania oznacza, że czas w telefonie różni się od serwera o ponad minutę: kody TOTP wtedy nie przejdą, włącz automatyczny czas w Ustawieniach.
- **Każdy telefon to osobne urządzenie** na liście w menu konta (Konto → Urządzenia); stamtąd wylogujesz zgubiony telefon. Zmiana hasła w przeglądarce i blokada konta wylogowują też telefony. Operacje wrażliwe (zmiana hasła, wylogowanie innego urządzenia, administracja) pytają o świeży kod z aplikacji uwierzytelniającej.
- **Blokada Face ID**: Konto → Bezpieczeństwo, z czasem od „Od razu” do „Po godzinie”. Administrator może wymagać blokady dla wszystkich. Gdy aplikacja jest w tle, przełącznik aplikacji nie pokazuje sekretów (klucze, kody).
- **Powiadomienia**: po pierwszym logowaniu aplikacja wyjaśnia, co przychodzi, i dopiero wtedy prosi o zgodę. Z ekranu blokady możesz zaakceptować lub odrzucić propozycję agenta (po odblokowaniu telefonu), odpowiedzieć na wzmiankę albo oznaczyć powiadomienie jako przeczytane. W Konto → Powiadomienia push wybierasz typy powiadomień i godziny ciszy dla tego telefonu. Domyślnie na ekranie blokady widać tylko „Nowe powiadomienie”, a treść pojawia się po pobraniu z serwera.
- **Bez sieci**: zadania i projekty są dostępne z pamięci telefonu. Zmiana statusu, priorytetu, osoby, nowy komentarz, podzadanie i oznaczenie jako przeczytane czekają w kolejce i wysyłają się same po powrocie sieci (bez duplikatów). Inne zmiany, np. edycja notatki, wymagają połączenia. Wylogowanie czyści pamięć telefonu.
- **Agent AI** (gdy administrator go włączył): karta **Agent** w pasku na dole (Propozycje są wtedy w **Więcej**). Przed pierwszą wiadomością aplikacja pokaże, do jakiego dostawcy trafią Twoje wiadomości. Odpowiedź pojawia się na żywo z listą kroków; usunięcie i większe zmiany zatwierdzasz przyciskiem w rozmowie. **Zapytaj agenta** (ikona ✦ albo menu **Więcej**) w zadaniu, notatce, diagramie i projekcie otwiera rozmowę o tym obiekcie. W zakładce **Dyskusja** projektu i w komentarzach wpisz `@` i wybierz Agenta AI, żeby odpowiedział na miejscu. Gdy zamkniesz aplikację w trakcie odpowiedzi, agent pracuje dalej, a rozmowa uzupełni się po powrocie.
- **Pasek kart na iPhonie**: w **Więcej → Ustawienia → Pasek kart** wybierasz do czterech sekcji (Mój dzień, Zadania, Agent, Czat, Propozycje, Projekty, Notatki, Diagramy, Artefakty, Aktywność, Kosz) i ich kolejność; **Więcej** zostaje zawsze ostatnią kartą i prowadzi do pozostałych sekcji. Układ zapisuje się tylko na tym telefonie; **Przywróć domyślny układ** wraca do ustawień fabrycznych.
- **Widgety** (od wersji 1.1): na ekranie startowym przytrzymaj puste miejsce, stuknij **Edytuj → Dodaj widget** i wybierz **Agents Project**. Do wyboru: **Mój dzień** (zadania na dziś, zaległe, decyzje), **Czeka na Ciebie** (propozycje agentów i wzmianki), **Projekt**, **Projekty**, **Zadania** i **Aktywność**, w rozmiarach od małego do dużego, a na iPadzie Mój dzień i Czeka na Ciebie także w bardzo dużym. Własne warianty (projekt, filtr, zakres) tworzysz w **Więcej → Ustawienia → Widgety** i wybierasz je po przytrzymaniu widgetu → **Edytuj widget**. Kółko przy zadaniu oznacza je jako gotowe bez otwierania aplikacji; w dużym Czeka na Ciebie są przyciski **Zaakceptuj**, **Odrzuć** (po odblokowaniu telefonu) i **Przeczytane**. Zmiana z widgetu wysyła się, gdy aplikacja się uruchomi albo odświeży w tle; do tego czasu przy zadaniu widać zegar. Mój dzień, Czeka na Ciebie i Projekt są też na ekranie blokady i w StandBy. Przełącznik **Ukryj tytuły, gdy telefon jest zablokowany** zostawia na zablokowanym ekranie same liczby; gdy administrator wymaga Face ID, jest zawsze włączony. Widgety dopasowują się do rozmiaru tekstu oraz trybu przyciemnionego i przezroczystego. Dane widgetów są tylko w telefonie i znikają po wylogowaniu.
- **Propozycje przy zapisie**: gdy serwer zamieni Twoją zmianę na propozycję, aplikacja to pokaże i zostawi poprzednią wartość do czasu decyzji.
- **iPad**: lista i szczegóły obok siebie (⌘⇧L chowa listę), zadanie w inspektorze obok tablicy, wiele okien i Stage Manager (zadanie, notatkę i diagram otworzysz w nowym oknie), przeciąganie zadań między kolumnami i oknami. Z klawiaturą: ⌘K szukaj, ⌘N nowe zadanie, ⇧⌘F filtr, ⌘R odśwież, strzałki i spacja na listach i tablicy, ⌘⏎ wysyła komentarz; pełna lista po przytrzymaniu ⌘. Diagramy edytujesz na iPadzie na płótnie, na iPhonie z menu węzła.
- **Inny serwer pod tym samym adresem**: jeśli pod zapisanym adresem odpowie inna instalacja, aplikacja ostrzeże i nie wyśle tam danych logowania. Wylogowanie jest w Konto; inny serwer wybierzesz po wylogowaniu przyciskiem **Zmień** przy nazwie serwera na ekranie logowania (potrzebny będzie nowy kod QR).

## Dostępność

Interfejs jest zgodny z WCAG 2.1 AA (audyt axe-core w obu motywach), w pełni obsługiwany z klawiatury, z linkiem „Przejdź do treści”.
