# Polityka prywatności aplikacji Agents Project

Obowiązuje od: `<DATA_WEJSCIA_W_ZYCIE>`

Ta polityka opisuje, jak aplikacja **Agents Project** na iPhone i iPad (dalej: aplikacja) przetwarza dane. Wydawcą aplikacji jest `<WYDAWCA_NAZWA>`, `<WYDAWCA_ADRES>` (dalej: wydawca). Kontakt w sprawach prywatności: `<KONTAKT_PRYWATNOSC_EMAIL>`.

## 1. Jak działa aplikacja

Aplikacja jest klientem serwera Agents Project, który prowadzi Twoja organizacja (pracodawca, zespół, klient). Adres serwera i klucz dostępu dostajesz od administratora organizacji jako kod QR albo link. Aplikacja łączy się **wyłącznie z tym serwerem**. Wydawca nie prowadzi serwera, przez który przechodzą Twoje dane, i nie ma do nich dostępu, chyba że sam prowadzi serwer dla Twojej organizacji na podstawie osobnej umowy.

**Administratorem Twoich danych na serwerze jest Twoja organizacja.** W sprawach danych zapisanych na serwerze (konto, zadania, komentarze, pliki) zwracaj się najpierw do administratora organizacji.

## 2. Jakie dane trafiają na serwer organizacji

- **Dane konta:** imię i nazwisko, adres e-mail, rola, hasło (serwer przechowuje tylko jego skrót), sekret weryfikacji dwuetapowej i kody zapasowe (zaszyfrowane albo jako skróty).
- **Treści, które tworzysz:** zadania, komentarze, notatki, diagramy, artefakty, zdjęcia i pliki dodane jako załączniki, decyzje o propozycjach agentów.
- **Dane urządzenia potrzebne do sesji:** nazwa urządzenia, model, wersja systemu i aplikacji, klucz publiczny sesji (DPoP), czas ostatniej aktywności, adres IP żądań oraz, jeśli zgodzisz się na powiadomienia, token powiadomień Apple (APNs).
- **Dziennik zdarzeń:** serwer zapisuje, kto i kiedy zmienił dane, w tym logowania. Służy bezpieczeństwu i historii zmian w zespole.

Cel: działanie aplikacji (logowanie, praca na zadaniach, powiadomienia) i bezpieczeństwo kont. Podstawę prawną i okres przechowywania na serwerze określa Twoja organizacja.

## 3. Czego aplikacja nie robi

- Nie zawiera reklam ani zewnętrznych narzędzi analitycznych i nie używa SDK firm trzecich.
- Nie śledzi Cię między aplikacjami i stronami innych firm i nie używa identyfikatora reklamowego (IDFA).
- Nie zbiera lokalizacji, kontaktów, danych o zdrowiu ani historii przeglądania.
- Nie sprzedaje ani nie udostępnia danych do celów marketingowych.

## 4. Dane tylko w telefonie

- **Pamięć podręczna** zadań i projektów oraz kolejka zmian czekających na sieć są zapisane w telefonie i znikają po wylogowaniu.
- **Tokeny sesji i klucze** są w pęku kluczy (Keychain) tylko na tym urządzeniu.
- **Diagnostyka** (awarie, zawieszenia, czas uruchomienia) z systemowego MetricKit zostaje w telefonie. Możesz ją sam skopiować z ekranu „Informacje” i przekazać pomocy technicznej; raport nie zawiera imienia, adresu e-mail ani treści.

## 5. Powiadomienia push

Powiadomienia wysyła serwer Twojej organizacji przez usługę Apple Push Notification service. W domyślnym trybie prywatnym Apple widzi tylko ogólny tekst („Nowe powiadomienie”), a treść aplikacja pobiera bezpośrednio z serwera organizacji. Powiadomienia wyłączysz w Ustawieniach iOS albo w aplikacji (Konto → Powiadomienia push).

## 6. Usunięcie konta

Konto usuniesz w aplikacji: **Więcej → Konto → Usuń konto** (na iPadzie: pasek boczny → Ustawienia → Konto), albo w przeglądarce w oknie „Bezpieczeństwo konta”. Po potwierdzeniu hasłem (i kodem weryfikacji dwuetapowej) serwer od razu:

- usuwa adres e-mail, imię i nazwisko, hasło, weryfikację dwuetapową, kody zapasowe, sesje, urządzenia z tokenami powiadomień, powiadomienia i zapisane filtry;
- blokuje konto na stałe.

Treści, które utworzyłeś w projektach (zadania, komentarze, notatki), są danymi organizacji i zostają, podpisane „Usunięty użytkownik”. Dziennik zdarzeń organizacji może zachować wpisy sprzed usunięcia. Usunięcia nie da się cofnąć. Aplikację usuniesz z telefonu jak każdą inną; razem z nią znikają dane zapisane w telefonie.

## 7. Twoje prawa

Masz prawo dostępu do swoich danych, ich sprostowania, usunięcia, ograniczenia przetwarzania i przenoszenia oraz sprzeciwu, a także prawo skargi do organu nadzorczego (w Polsce: Prezes Urzędu Ochrony Danych Osobowych). W sprawie danych na serwerze kontaktuj się z administratorem swojej organizacji; w sprawie samej aplikacji z wydawcą: `<KONTAKT_PRYWATNOSC_EMAIL>`.

## 8. Dzieci

Aplikacja jest narzędziem do pracy zespołowej dla kont zakładanych przez organizacje i nie jest skierowana do dzieci.

## 9. Zmiany polityki

O zmianach informujemy w opisie aktualizacji aplikacji w App Store i na tej stronie, z nową datą obowiązywania.
