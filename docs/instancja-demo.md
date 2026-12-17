# Instancja demo dla App Review

Serwer Agents Project z danymi przykładowymi, na którym recenzent Apple (i osoby oglądające aplikację przed wdrożeniem) loguje się aplikacją iOS. Notatki dla recenzenta i wartości do wpisania w App Store Connect: `agents-project-ios/docs/app-store/notatki-dla-recenzenta.md`. Ogólne procedury (wdrożenie, backup, alerty): [runbook](runbook.md).

## Właściciel

| Rola | Kto |
|---|---|
| Właściciel instancji (serwer, DNS, koszty, reset) | `<WLASCICIEL_DEMO>` |
| Kontakt dla App Review (telefon, e-mail w App Store Connect) | `<KONTAKT_APP_REVIEW>` |
| Zastępstwo | `<ZASTEPCA_DEMO>` |

Plan I9 zostawia decyzję o właścicielu do wysyłki 1.0: bez wpisanego właściciela nie wysyłamy aplikacji do recenzji. Instancja musi działać przez cały czas recenzji i przy każdej kolejnej wersji, bo App Review sprawdza też aktualizacje.

## Założenia

- **Osobny serwer i osobna baza**, nigdy produkcja: dane demo są zerowane codziennie, a konto recenzenta ma hasło zapisane w App Store Connect. Wystarczy najmniejszy serwer z runbooka (2 vCPU, 4 GB), bez stosu monitoringu.
- Adres `<ADRES_DEMO>` (np. `https://demo.<domena>`), wdrożenie jak w [runbooku, sekcja 2](runbook.md#pierwsze-wdrozenie), z własnym `.env.prod` i **własnym `API_KEY_PEPPER`**. Pepper nie może się zmieniać między wykonaniem migawki a resetem: od niego zależą skróty klucza aplikacji, kodów zapasowych i kluczy agentów w migawce.
- Bez backupu do S3: stan wzorcowy to lokalna migawka (niżej). Kopię migawki trzymaj poza serwerem (sejf haseł albo prywatny bucket), żeby odtworzenie serwera nie wymagało ponownego przygotowania danych.
- Poczta: Mailpit albo dostawca z limitem; na demo nie wysyłamy e-maili do prawdziwych osób (konta mają adresy w domenie `<DOMENA_DEMO>` bez skrzynek albo z jedną skrzynką właściciela).

## Konta

| Konto | Rola | Do czego |
|---|---|---|
| `<EMAIL_ADMIN_DEMO>` | Admin | właściciel: klucze aplikacji, zasady, przygotowanie danych; TOTP w aplikacji uwierzytelniającej właściciela |
| `<EMAIL_DEMO>` | Member | recenzent App Review |
| 3–5 kont przykładowych | Member, Viewer | autorzy zadań i komentarzy (np. „Piotr Nowak”, „Katarzyna Wiśniewska”); nikt się na nie nie loguje |
| agenci „Asystent kodu” (pełny), „Recenzent” (draft) | agent | treści i propozycje od agentów |

### Konto recenzenta i weryfikacja dwuetapowa

**Luka:** serwer nie ma zasady zwalniającej konto z TOTP. Weryfikacja dwuetapowa jest obowiązkowa dla wszystkich (`MobileAuthService.login`: konto bez TOTP dostaje `setup_required` i tokeny działające tylko na konfigurację konta), a `mobile_settings` nie ma pola w rodzaju „konta bez TOTP”. Plan I9 zakładał „konto demo bez wymogu TOTP przez politykę”; takiej polityki nie ma ani w API (`updateMobileSettingsSchema`), ani w panelu.

Obejście bez zmian w serwerze, którego używamy:

1. Konto recenzenta ma TOTP skonfigurowany przez właściciela (sekret w sejfie haseł, nie u recenzenta).
2. Właściciel generuje **kody zapasowe** (menu konta → Bezpieczeństwo konta → Weryfikacja dwuetapowa → Nowe kody zapasowe, `POST /auth/totp/recovery-codes`; 10 kodów, każdy działa raz) i przed wykonaniem migawki zapisuje je w sejfie.
3. Recenzent loguje się e-mailem, hasłem i kodem zapasowym (aplikacja: „Użyj kodu zapasowego”). Trzy kody idą do notatek dla recenzenta.
4. Codzienny reset przywraca migawkę, a z nią wszystkie 10 kodów jako niewykorzystane.

Ograniczenie: operacje wymagające step-up (zmiana hasła, wylogowanie innego urządzenia, administracja) chcą kodu z aplikacji uwierzytelniającej, więc recenzent ich nie wykona; konto Member ich nie potrzebuje. Docelowo warto dodać do serwera zasadę „konta demo” (lista kont bez TOTP, dostępna tylko gdy `DEMO_MODE=true` w `.env`, z ostrzeżeniem w panelu) albo stały kod dla jednego konta. To zmiana w bezpieczeństwie logowania: wymaga ADR i przeglądu według `docs/bezpieczenstwo.md`.

## Aplikacja mobilna na demo

Administracja → Aplikacja mobilna (albo `PATCH /mobile/admin/settings`):

| Zasada | Wartość | Dlaczego |
|---|---|---|
| Nazwa instancji | „Agents Project · demo” | recenzent widzi, że to serwer demonstracyjny |
| Aplikacja mobilna włączona | tak | |
| Minimalna wersja | wersja wysyłana do recenzji albo niższa | wyższa zablokuje recenzenta ekranem aktualizacji |
| Bezczynność / limit sesji | 30 / 180 dni (domyślne) | reset i tak kończy sesje codziennie |
| Face ID przy otwarciu | wyłączone | jeden ekran mniej dla recenzenta; aplikacja i tak pozwala włączyć blokadę w ustawieniach |
| Identyfikator App Attest | `<TEAM_ID>.pl.pakumi.agents-project-ios` | |
| Wymagaj App Attest | **nie** | recenzent używa kompilacji z App Store Connect (środowisko `production`), ale wyłączona opcja chroni przed odrzuceniem, gdyby poświadczenie się nie udało |
| Treść powiadomień | prywatna (domyślna) | |
| Przypinanie certyfikatu | puste | certyfikat Let's Encrypt zmienia klucz przy odnowieniu |

**Klucz aplikacji „App Review”:** Administracja → Aplikacja mobilna → Klucze → Nowy klucz, nazwa „App Review”, bez daty wygaśnięcia (`POST /mobile/admin/keys` z `name`, `expiresAt: null`). Okno pokazuje klucz tylko raz, razem z kodem QR i linkiem `agentsproject://connect?server=…&key=…`. Zrzut kodu QR i link zapisz w sejfie; trafiają do App Store Connect (załącznik i notatki). Klucz jest w migawce, więc reset go nie zmienia.

**Powiadomienia push (opcjonalnie):** klucz APNs (.p8) z konta, na którym publikujemy aplikację, w zakładce Powiadomienia. Bez niego aplikacja działa, tylko nie dostaje pushy. Kompilacja z App Store Connect rejestruje token w środowisku `production`.

## Dane przykładowe

Brak gotowego seedu dla demo: `scripts/seed-dev.mjs` tworzy tylko 2 projekty, 9 zadań i 2 notatki, bez agentów, propozycji, diagramów i komentarzy. Do czasu osobnego skryptu dane przygotowuje właściciel raz, przed pierwszą migawką:

1. `SEED_API_URL=https://<ADRES_DEMO>/api/v1 DEV_ADMIN_EMAIL=… DEV_ADMIN_PASSWORD=… DEV_ADMIN_TOTP_SECRET=… node scripts/seed-dev.mjs` (zmienne zamiast `.env`; skrypt loguje się jak przeglądarka).
2. W webie jako administrator: konta przykładowe (Administracja → Użytkownicy → Utwórz konto), członkowie projektów, kilka komentarzy ze wzmiankami, terminy w najbliższym tygodniu, etykiety, jeden zrzut ekranu w załącznikach zadania.
3. Agenci: „Asystent kodu” w trybie pełnym i „Recenzent” w trybie draft, oba z zakresem na projekty demo. Kluczem API każdego (curl z zakładki **REST (curl)** w oknie klucza): diagram architektury (`POST /diagrams`), artefakt HTML z raportem (`POST /artifacts`), komentarz w zadaniu oraz 3–4 zmiany od „Recenzenta”, które staną się **propozycjami** czekającymi na decyzję (np. podniesienie priorytetu, nowe zadanie, zmiana w notatce).
4. Konto recenzenta: Member w projektach demo, przypisane 3–4 zadania (część z terminem na dziś i jutro), wzmianka od agenta, żeby „Mój dzień” i powiadomienia miały treść.
5. Po zakończeniu klucze API agentów odwołaj albo zostaw bez dalszego użycia; nie są potrzebne recenzentowi.

Wzorem treści mogą być dane trybu pokazowego aplikacji (`agents-project-ios/Packages/APKit/Sources/APFeatures/DemoData/DemoSeed.swift`): te same projekty, osoby i propozycje widać na zrzutach w App Store, więc recenzent zobaczy to samo, co na zrzutach.

## Migawka i codzienny reset

### Wykonanie migawki (po przygotowaniu danych i po każdej rotacji klucza)

```bash
cd /opt/agents-project
mkdir -p /var/lib/ap-demo && chmod 700 /var/lib/ap-demo
dc_() { docker compose -f docker-compose.prod.yml --env-file .env.prod "$@"; }
dc_ exec -T postgres pg_dump -U ap -d ap -Fc -Z 6 --no-owner > /var/lib/ap-demo/golden.dump
dc_ exec -T api tar -C /data/uploads -czf - . > /var/lib/ap-demo/uploads.tar.gz   # STORAGE_DRIVER=fs
date -u +%F > /var/lib/ap-demo/golden.date
```

Te same polecenia co w `scripts/backup.sh` (zrzut `pg_dump -Fc`, archiwum wolumenu `uploads`), tylko do lokalnego katalogu i bez szyfrowania S3. Migawka zawiera skróty klucza „App Review” i kodów zapasowych: traktuj ją jak sekret.

### Reset (cron, codziennie 03:00 UTC)

Szkic skryptu `scripts/demo-reset.sh` (jeszcze nie ma go w repozytorium; oparty na `scripts/restore.sh --replace`, ale bez pytania o potwierdzenie i z lokalnej migawki):

```bash
#!/usr/bin/env bash
# Przywraca instancję demo do migawki /var/lib/ap-demo. Tylko na serwerze demo!
set -euo pipefail
cd /opt/agents-project
[[ "$(grep -E '^DEMO_INSTANCE=' .env.prod | cut -d= -f2)" == "true" ]] || { echo "To nie jest serwer demo"; exit 1; }
SNAP=/var/lib/ap-demo
dc_() { docker compose -f docker-compose.prod.yml --env-file .env.prod "$@"; }
psql_() { dc_ exec -T postgres psql -U ap -v ON_ERROR_STOP=1 -qtA "$@"; }

dc_ stop caddy web api worker
psql_ -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = 'ap' and pid <> pg_backend_pid()" > /dev/null
psql_ -d postgres -c 'drop database if exists "ap"'
psql_ -d postgres -c 'create database "ap"'
dc_ exec -T postgres pg_restore -U ap -d ap --no-owner --exit-on-error < "$SNAP/golden.dump"

# Terminy względem dzisiaj: przesunięcie o liczbę dni od wykonania migawki.
shift=$(( ( $(date -u +%s) - $(date -u -d "$(cat "$SNAP/golden.date")" +%s) ) / 86400 ))
psql_ -d ap -c "update tasks set due_date = due_date + $shift where due_date is not null"

# Pliki (STORAGE_DRIVER=fs): wolumen uploads od nowa.
dc_ run --rm --no-deps -T --entrypoint sh api -c 'rm -rf /data/uploads/* && tar -C /data/uploads -xzf -' < "$SNAP/uploads.tar.gz"

# Redis: blokady logowania, bilety MFA, kolejki ze zdarzeniami sprzed resetu.
dc_ exec -T redis sh -c 'redis-cli -a "$REDIS_PASSWORD" --no-auth-warning FLUSHALL' > /dev/null
dc_ up -d
curl -fsS "https://$(grep -E '^DOMAIN=' .env.prod | cut -d= -f2)/api/v1/health/ready" > /dev/null && echo "Reset demo: OK $(date -u +%FT%TZ)"
```

Cron (root): `0 3 * * * /opt/agents-project/scripts/demo-reset.sh >> /var/log/ap-demo-reset.log 2>&1`.

Do sprawdzenia przy pierwszym uruchomieniu: zmienna `DEMO_INSTANCE=true` w `.env.prod` jest tylko zabezpieczeniem skryptu (serwer jej nie czyta); worker po starcie sam rejestruje zadania cykliczne (`upsertJobScheduler` w `worker.service.ts`), więc `FLUSHALL` ich nie gubi; nazwy wolumenów i usługi zgadzają się z `docker-compose.prod.yml`.

Skutki resetu dla użytkownika aplikacji: urządzenia zalogowane po migawce znikają z bazy, więc aplikacja dostaje `session-expired` i prosi o ponowne logowanie (klucz aplikacji i adres zostają, bo są w migawce). Zmiany recenzenta przepadają, `instanceId` się nie zmienia (jest w migawce), więc aplikacja nie ostrzega o innym serwerze. Zdarzenia w Aktywności i na mapie aktywności zostają z dnia migawki; migawkę z nowymi zdarzeniami warto odświeżać co miesiąc albo przed każdą wysyłką do recenzji.

## Rotacja klucza „App Review”

Kiedy: wyciek (klucz jest w App Store Connect, czyli u Apple i u każdego z dostępem do konta), co najmniej raz w roku i po zmianie właściciela.

1. Administracja → Aplikacja mobilna → Klucze → „App Review” → **Rotacja** z okresem przejściowym 7 dni (`POST /mobile/admin/keys/:id/rotate`, `graceDays` 0–30, domyślnie 7). Przy wycieku: okres 0 albo **Odwołaj** z „wyloguj urządzenia” (`POST /mobile/admin/keys/:id/revoke`, `revokeDevices: true`).
2. Nowy kod QR i link zapisz w sejfie; podmień załącznik i link w App Store Connect (App Review Information). Wersja w trakcie recenzji: odpowiedz recenzentowi w Resolution Center z nowym linkiem.
3. **Od razu wykonaj nową migawkę**: inaczej najbliższy reset przywróci stary klucz (a z nim stare skróty) i nowy przestanie działać.
4. Hasło konta recenzenta i kody zapasowe zmieniaj tak samo: zmiana, nowe kody, nowa migawka, aktualizacja App Store Connect.

## Przed wysłaniem do recenzji

- [ ] `curl -fsS https://<ADRES_DEMO>/api/v1/health/ready` i `curl -fsS https://<ADRES_DEMO>/api/v1/mobile/server` (`mobile.enabled: true`).
- [ ] Ostatni reset w `/var/log/ap-demo-reset.log` z wynikiem OK, migawka nie starsza niż miesiąc.
- [ ] Minimalna wersja w zasadach nie wyższa niż wysyłana wersja.
- [ ] Na telefonie z kompilacją z TestFlight: połączenie kodem QR z załącznika i linkiem, logowanie kontem recenzenta i kodem zapasowym, Mój dzień ma treść, propozycje czekają, akceptacja działa.
- [ ] Wartości w App Store Connect (adres, link, załącznik, konto, kody, kontakt) zgodne z sejfem.
- [ ] Właściciel i kontakt wpisani wyżej i w App Store Connect.
