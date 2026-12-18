# Runbook operacyjny: Agents Project 1.0

Dokument dla osoby, która utrzymuje produkcję. Każdy alert z `deploy/observability/alerts.yml` ma tu swoją sekcję (link w adnotacji `runbook`).

- Cele: **RTO 4 h** (przywrócenie działania po awarii), **RPO 24 h** (maksymalna utrata danych przy codziennym backupie; zob. [Backup](#backup)).
- Docelowa wydajność: p95 API < 200 ms przy 25 agentach (pomiar: [testy obciążeniowe](testy-obciazeniowe.md)).
- Instancja demo z danymi przykładowymi dla recenzji aplikacji iOS ma osobny runbook: [instancja-demo.md](instancja-demo.md).
- Hosting (ADR-006) nie jest jeszcze rozstrzygnięty. Runbook opisuje wariant z jednym serwerem i Docker Compose; obrazy i skrypty nie zależą od dostawcy.

## Spis treści

1. [Architektura w skrócie](#architektura-w-skrocie)
2. [Pierwsze wdrożenie](#pierwsze-wdrozenie)
3. [Wydanie nowej wersji i wycofanie](#wydanie-nowej-wersji)
4. [Monitoring](#monitoring)
5. [Alerty: co robić](#alerty)
6. [Backup](#backup) i [odtworzenie z kopii](#odtworzenie-z-kopii)
7. [Odtworzenie całego serwera (DR)](#odtworzenie-serwera)
8. [Rotacja sekretów](#rotacja-sekretow)
9. [Incydent bezpieczeństwa](#incydent-bezpieczenstwa)
10. [Zadania okresowe](#zadania-okresowe)
11. [Przekaźnik push](#przekaznik-push)

<a id="architektura-w-skrocie"></a>
## 1. Architektura w skrócie

| Kontener | Rola | Dane | Uwagi |
| --- | --- | --- | --- |
| `caddy` | TLS (Let's Encrypt), HSTS, proxy | `caddy_data` | Jedyne otwarte porty: 80, 443 |
| `web` | Next.js (UI) | brak | `/api/*` przekazuje do `api` |
| `api` | NestJS REST, SSE `/api/v1/stream`, MCP `/api/v1/mcp` | brak | Health: `/api/v1/health`, gotowość: `/api/v1/health/ready` |
| `worker` | Outbox zdarzeń, webhooki, kosz, przypomnienia, e-maile | brak | Ten sam obraz co `api`, `node dist/worker.js` |
| `postgres` | Dane (Postgres 17) | `pgdata` | Backup: `scripts/backup.sh` |
| `redis` | Kolejki BullMQ, pub/sub SSE, limity | `redisdata` (AOF) | Hasło `REDIS_PASSWORD` |
| `migrate` | Migracje przy starcie | brak | Kończy się przed startem `api` i `worker` |

Monitoring (`docker-compose.observability.yml`): Prometheus, Alertmanager, Grafana, Jaeger, GlitchTip, eksportery Postgresa, Redisa i hosta. Panele słuchają tylko na `127.0.0.1` serwera.

Logi: `docker compose -f docker-compose.prod.yml logs -f --since 1h api worker`. Nieudane logowania i blokady kont są w logu `api` jako `auth.login_failed` / `auth.login_locked` (bez adresu e-mail, z końcówką skrótu konta i IP).

Skrót używany niżej:

```bash
alias dc='docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml --env-file .env.prod'
```

<a id="pierwsze-wdrozenie"></a>
## 2. Pierwsze wdrożenie

Serwer: Linux z Docker Engine i Compose v2, min. 2 vCPU, 4 GB RAM (8 GB z monitoringiem), 40 GB SSD. Firewall: tylko 22, 80, 443. Logowanie SSH tylko kluczem.

1. Sklonuj repozytorium do `/opt/agents-project` i przejdź na tag wydania: `git checkout v1.0.0`.
2. `cp .env.prod.example .env.prod && chmod 600 .env.prod`. Wygeneruj sekrety (`openssl rand -hex 32`) dla `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `API_KEY_PEPPER`, `BACKUP_PASSPHRASE`, `GRAFANA_ADMIN_PASSWORD`, `GLITCHTIP_DB_PASSWORD`, `GLITCHTIP_SECRET_KEY`.
3. **`API_KEY_PEPPER` i `BACKUP_PASSPHRASE` zapisz też w sejfie haseł poza serwerem.** Bez peppera po odtworzeniu przestaną działać klucze agentów i webhooki; bez hasła backupu kopie są bezużyteczne.
4. Rekord DNS `A`/`AAAA` dla `DOMAIN` na serwer.
5. Monitoring: `cp deploy/observability/alertmanager.example.yml deploy/observability/alertmanager.yml`, uzupełnij SMTP i odbiorcę, hasło SMTP zapisz w `deploy/observability/smtp_password` (`chmod 600`). Utwórz katalog na metryki backupu: `sudo mkdir -p /var/lib/node_exporter/textfile`.
6. Start: `dc up -d --build`. Sprawdź: `curl -fsS https://$DOMAIN/api/v1/health/ready`.
7. Pierwszy administrator:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api node dist/cli/create-admin.js --email anna@firma.pl --name "Anna Nowak"
   ```
8. GlitchTip: tunel (zob. [Monitoring](#monitoring)), `http://localhost:8001`, utwórz konto administratora (`docker compose … exec glitchtip ./manage.py createsuperuser`), organizację i projekt „agents-project” (platforma Node). DSN z ustawień projektu wpisz do `SENTRY_DSN` jako `http://<klucz>@glitchtip:8000/<id>` i zrób `dc up -d api worker`.
9. Backup w cron (root): `15 2 * * * cd /opt/agents-project && ./scripts/backup.sh >> /var/log/ap-backup.log 2>&1`. Uruchom raz ręcznie i od razu wykonaj [test odtworzenia](#odtworzenie-z-kopii).
10. Lista kontrolna przed otwarciem dla użytkowników: [docs/podrecznik-administratora.md](podrecznik-administratora.md#lista-kontrolna-uruchomienia).

<a id="wydanie-nowej-wersji"></a>
## 3. Wydanie nowej wersji i wycofanie

```bash
cd /opt/agents-project
./scripts/backup.sh                       # świeża kopia przed migracjami
git fetch --tags && git checkout v1.0.1
APP_VERSION=1.0.1 dc up -d --build        # migrate uruchomi się przed api/worker
curl -fsS https://$DOMAIN/api/v1/health/ready
```

Sprawdź po wydaniu: logowanie, lista zadań, panel Grafany (5xx i p95 przez 15 minut), brak nowych błędów w GlitchTip.

**Wycofanie.** Migracje są tylko „w przód”.
- Jeśli wydanie **nie zmieniało** schematu: `git checkout <poprzedni tag> && dc up -d --build`.
- Jeśli **zmieniało**: odtwórz bazę z kopii zrobionej przed wydaniem (`./scripts/restore.sh --key db/<znacznik>.dump --replace`) na poprzedniej wersji kodu. Zmiany od czasu kopii przepadną, więc decyzję podejmuje właściciel produktu.

<a id="monitoring"></a>
## 4. Monitoring

Panele są dostępne tylko przez tunel SSH:

```bash
ssh -L 3001:localhost:3001 -L 8001:localhost:8001 -L 9090:localhost:9090 -L 9093:localhost:9093 -L 16686:localhost:16686 admin@serwer
```

| Adres (po tunelu) | Co |
| --- | --- |
| http://localhost:3001 | Grafana, dashboard „Agents Project” (p95, ruch, błędy, outbox, webhooki, Postgres) |
| http://localhost:8001 | GlitchTip: błędy 500 API i nieudane zadania workera ze stosami |
| http://localhost:16686 | Jaeger: ślady żądań (API → Postgres/Redis) |
| http://localhost:9090/alerts | Prometheus: stan alertów |
| http://localhost:9093 | Alertmanager: wyciszenia (np. na czas prac) |

Do GlitchTip i śladów nie trafiają ciasteczka, nagłówki `Authorization`, treść żądań ani wartości parametrów SQL.

<a id="alerty"></a>
## 5. Alerty: co robić

<a id="api-nie-odpowiada"></a>
### ApiNiedostepne (critical)

1. `dc ps api` oraz `dc logs --since 15m api`. Szukaj błędów startu (konfiguracja, migracje) albo `OOMKilled` (`docker inspect … | grep OOM`).
2. Sprawdź gotowość: `dc exec api wget -qO- http://127.0.0.1:4000/api/v1/health/ready`. Odpowiedź 503 z `checks` mówi, czy problemem jest baza, czy Redis (sekcje niżej).
3. Restart: `dc restart api`. Jeśli kontener nie wstaje po wydaniu, [wycofaj wersję](#wydanie-nowej-wersji).

<a id="worker-nie-dziala"></a>
### WorkerNiedostepny / ZadanieCykliczneNieudane

Skutek: zdarzenia nie trafiają do SSE i webhooków, kosz się nie czyści, e-maile z podsumowaniem nie wychodzą. Dane użytkowników są bezpieczne (outbox w bazie).
1. `dc logs --since 30m worker`; błąd zadania ze stosem jest też w GlitchTip (pole `job` w szczegółach zdarzenia).
2. `dc restart worker`. Po starcie dispatcher sam nadrobi zaległe zdarzenia od kursora `dispatch_state`.

<a id="baza-danych"></a>
### Agent AI nie odpowiada

1. Administracja → Agent AI → **Testuj**. Błąd klucza, limitu albo modelu u dostawcy jest w komunikacie; zakładka **Zapytania** z filtrem **Błędy** pokazuje, od kiedy.
2. Zapytania stoją w stanie „W kolejce”: worker nie działa albo nie słucha (`dc logs --since 15m worker | grep -i assistant`). Runner co 5 s sprawdza zaległe przebiegi, więc wystarczy działający worker (`dc restart worker`).
3. „Budżet wyczerpany” albo „dzienny limit”: zmień limity w zakładce **Dostęp i limity**. Przebiegi bez postępu przez 30 minut runner sam kończy błędem.

### PostgresNiedostepny

1. `dc logs --since 15m postgres`, `df -h` (pełny dysk to najczęstsza przyczyna, zob. [Dysk](#dysk)).
2. `dc restart postgres`. Po restarcie `api` i `worker` łączą się ponownie same.
3. Uszkodzone dane (błędy `invalid page`, `could not read block`): zatrzymaj aplikację i [odtwórz z kopii](#odtworzenie-z-kopii).

<a id="redis"></a>
### RedisNiedostepny

Skutek: brak SSE na żywo, webhooki i zadania czekają, limity nie działają (żądania API mogą zwracać 500). Kolejki przetrwają restart (AOF).
1. `dc logs --since 15m redis`, `dc restart redis`, potem `dc restart api worker`.

<a id="wolne-api"></a>
### WysokaLatencjaP95 (warning)

1. Grafana: panel „p95 według ścieżki” wskaże endpoint. Jaeger: najwolniejsze ślady z tej ścieżki pokażą, czy czas zjada SQL.
2. Postgres: `dc exec postgres psql -U ap -c "select pid, now()-query_start as czas, left(query,120) from pg_stat_activity where state <> 'idle' order by 2 desc limit 10"`.
3. Ruch agentów: Administracja → Agenci → statystyki. Pojedynczy agent w pętli: obniż mu limit albo zawieś klucz.
4. Host: CPU i pamięć w Grafanie (node-exporter). Trwale wysoka latencja przy normalnym ruchu oznacza, że trzeba zwiększyć serwer.

<a id="bledy-5xx"></a>
### DuzoBledow5xx (critical)

1. GlitchTip: nowe błędy od ostatniego wydania (wydanie jest w tagu `release`).
2. Jeśli zaczęło się po wydaniu: [wycofaj](#wydanie-nowej-wersji). Jeśli razem z alertem bazy lub Redisa: zacznij od nich.

<a id="outbox"></a>
### OutboxOpozniony

Dispatcher nie nadąża albo stoi. `dc logs worker | grep -i dispatch`. Duży import danych chwilowo podnosi kolejkę; alert po 10 minutach powyżej 500 zdarzeń oznacza problem. Restart `worker`.

<a id="webhooki"></a>
### WebhookiNieudane

Odbiorca webhooka nie odpowiada. Administracja → Agenci → agent → Webhooki → Dostarczenia pokaże kod i błąd. Webhook wyłącza się sam po serii porażek; właściciel agenta włącza go ponownie po naprawie odbiorcy, a nieudane dostarczenia można ponowić z panelu.

<a id="dysk"></a>
### MaloMiejscaNaDysku

`docker system df`, `du -sh /var/lib/docker/volumes/*`. Bezpiecznie: `docker image prune -a` (stare obrazy po wydaniach), `docker builder prune`. Nie usuwaj wolumenów `pgdata`, `uploads`, `redisdata`. Duże `uploads` przy sterowniku `fs`: rozważ przejście na S3 (podręcznik administratora).

<a id="backup"></a>
## 6. Backup

`scripts/backup.sh` (cron, codziennie 02:15):

1. `pg_dump -Fc` (spójna migawka), kontrola archiwum `pg_restore --list`.
2. Przy `STORAGE_DRIVER=fs` archiwum wolumenu `uploads`. Przy S3: włącz wersjonowanie i regułę cyklu życia bucketu u dostawcy.
3. Szyfrowanie AES-256-GCM (`BACKUP_PASSPHRASE`, klucz ze scrypt) i wysyłka do `BACKUP_S3_BUCKET` jako `db/<znacznik>.dump` i `uploads/<znacznik>.tar.gz`.
4. Retencja `BACKUP_RETENTION_DAYS` (najnowsza kopia nie jest usuwana nigdy).
5. Metryki dla alertów `BrakSwiezegoBackupu` (brak udanej kopii od 26 h) i `BackupNieudany`.

Alert backupu: `tail -50 /var/log/ap-backup.log`. Typowe przyczyny: zła data lub uprawnienia kluczy S3, pełny dysk w `BACKUP_WORK_DIR`, zatrzymany Postgres. Po naprawie uruchom `./scripts/backup.sh` ręcznie.

RPO 24 h wynika z codziennej kopii. Mniejsze RPO: częstszy cron (np. co 6 h; kopia trwa sekundy) albo w przyszłości archiwizacja WAL (pgBackRest), co wymaga decyzji o hostingu (ADR-006).

<a id="odtworzenie-z-kopii"></a>
### Odtworzenie z kopii

**Test (co miesiąc, nie dotyka produkcji):**

```bash
./scripts/restore.sh            # najnowsza kopia do bazy ap_restore_<data>, kontrola liczności, usunięcie bazy
./scripts/restore.sh --keep     # zostawia bazę testową do ręcznego obejrzenia
```

Wynik (czas, liczba zadań, zdarzeń, ostatnie zdarzenie) wpisz do dziennika testów odtworzenia w podręczniku administratora.

**Awaria danych (zastąpienie bazy produkcyjnej):**

```bash
./scripts/restore.sh --replace                                   # najnowsza kopia
./scripts/restore.sh --key db/20261209T021500Z.dump --replace    # konkretna kopia (lista: zob. niżej)
```

Skrypt pyta o nazwę bazy, zatrzymuje `caddy web api worker`, odtwarza bazę i pliki (`fs`), sprawdza spójność i uruchamia aplikację. Lista kopii:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm --no-deps -e BACKUP_S3_BUCKET -e BACKUP_S3_ENDPOINT -e BACKUP_S3_REGION -e BACKUP_S3_ACCESS_KEY -e BACKUP_S3_SECRET_KEY api node dist/cli/backup-s3.js list db/
```

Zmierzone czasy (scripts/restore.sh, baza 1,4 GB, 2 mln zdarzeń, kopia 76 MB): backup 7 s, pobranie 1 s, odtworzenie i kontrola 21 s.

<a id="odtworzenie-serwera"></a>
## 7. Odtworzenie całego serwera (DR, cel: 4 h)

| Krok | Szacowany czas |
| --- | --- |
| Nowy serwer, Docker, firewall, klucz SSH | 30–60 min |
| Repozytorium na tagu wydania, `.env.prod` z sejfu haseł | 15 min |
| `dc up -d --build` (budowa obrazów) | 10–15 min |
| `./scripts/restore.sh --replace` | kilka minut (patrz pomiar wyżej) |
| Zmiana DNS na nowy adres (TTL rekordu ustaw na 300 s już teraz) | 5–60 min |
| Sprawdzenie: logowanie, zadania, pliki, agent testowy, alerty | 15 min |
| **Razem** | **ok. 1,5–2,5 h** |

Bez `API_KEY_PEPPER` z sejfu dane wrócą, ale wszystkie klucze API agentów i sekrety webhooków trzeba będzie wydać ponownie.

<a id="rotacja-sekretow"></a>
## 8. Rotacja sekretów

| Sekret | Jak | Skutek |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | `ALTER USER ap PASSWORD '…'` w psql, zmiana w `.env.prod`, `dc up -d` | Krótki restart `api`/`worker` |
| `REDIS_PASSWORD` | Zmiana w `.env.prod`, `dc up -d` | Restart Redisa, kolejki zostają |
| `API_KEY_PEPPER` | Tylko po wycieku: zmiana i restart | **Unieważnia wszystkie klucze API i webhooki**; administratorzy wydają nowe klucze, właściciele agentów rotują sekrety webhooków |
| `BACKUP_PASSPHRASE` | Nowe kopie z nowym hasłem; stare hasło trzymaj w sejfie do końca retencji | Brak |
| Klucz API agenta | Panel: Agenci i klucze API → agent → rotacja klucza (stary działa jeszcze przez wybrany okres przejściowy: 0, 1, 24 h albo 7 dni) | Agent musi dostać nowy klucz |
| Hasło użytkownika | Menu konta → Hasło i sesje; wylogowuje inne urządzenia | Brak |

<a id="incydent-bezpieczenstwa"></a>
## 9. Incydent bezpieczeństwa

1. **Wyciek klucza API agenta:** Administracja → Agenci → Odwołaj klucz (działa natychmiast, także dla otwartych strumieni SSE przy najbliższym sprawdzeniu). Przejrzyj Aktywność agenta i cofnij jego zmiany przyciskiem „Cofnij”.
2. **Przejęte konto użytkownika:** Administracja → Użytkownicy → Zablokuj (kończy sesje), reset hasła, przegląd Aktywności.
3. **Podejrzane logowania:** `dc logs api | grep -E 'auth.login_(failed|locked)'`. Blokada konta po 10 nieudanych próbach trwa 15 minut (`LOGIN_LOCKOUT_ATTEMPTS`).
4. Zapisz przebieg w dzienniku incydentów (co, kiedy, kto, skutki, działania). Zdarzenia w tabeli `events` są dziennikiem audytu.

<a id="zadania-okresowe"></a>
## 10. Zadania okresowe

| Co | Kiedy |
| --- | --- |
| Przegląd alertów i GlitchTip | codziennie |
| Test odtworzenia `./scripts/restore.sh` | co miesiąc |
| Aktualizacja obrazów bazowych i zależności (`pnpm audit`, nowe wydanie) | co miesiąc |
| Przegląd agentów i kluczy (wygasające, nieużywane) | co miesiąc |
| Agent AI: koszt wobec budżetu, błędy w zakładce Zapytania, cennik modelu | co miesiąc |
| Pełne ćwiczenie DR na czystym serwerze | co pół roku |
| Przegląd bezpieczeństwa (ASVS L2, `docs/bezpieczenstwo.md`) | przed każdym większym wydaniem |
| Instancja demo dla App Review: log codziennego resetu, odświeżenie migawki ([instancja-demo.md](instancja-demo.md)) | co miesiąc i przed każdą wysyłką aplikacji iOS do recenzji |

<a id="przekaznik-push"></a>
## 11. Przekaźnik push

Przekaźnik `agents-project-push-api` (ADR-031) trzyma klucz .p8 wydawcy; instancje wysyłają przez niego push z kluczem `ap_rly_`. Na naszym serwerze działa w profilu `push`, tylko w sieci Dockera. Każdy krok da się cofnąć, a do przełączenia trybu w panelu nic się nie zmienia dla użytkowników.

1. **Nowa wersja aplikacji** (jak w [sekcji 3](#wydanie-nowej-wersji)). Migracja tylko dodaje kolumny, tryb zostaje „Bezpośrednio do Apple”. Sprawdź: Powiadomienia → „Wyślij test na mój telefon”.
2. **Pliki i zmienne:** `deploy/push/apns-key.p8` (ten sam .p8 co w panelu), w `.env.prod` `PUSH_APNS_KEY_ID`, `PUSH_APNS_TEAM_ID`, `PUSH_APNS_BUNDLE_ID`, `PUSH_KEY_PEPPER`.
3. **Klient dla naszej instancji:**
   ```bash
   dc --profile push build push-api
   dc --profile push run --rm --no-deps push-api node dist/cli.js client:create "Pakumi produkcja"
   ```
   Wpis JSON dopisz do `deploy/push/clients.json`, klucz `ap_rly_…` zapisz w sejfie haseł (pokazywany raz). Potem `chown 1000:1000 deploy/push/* && chmod 600 deploy/push/*`.
4. **Start:** `dc --profile push up -d push-api`, potem `dc exec api wget -qO- http://push-api:4100/v1/health`.
5. **Panel:** Powiadomienia → „Przez przekaźnik push”: adres `http://push-api:4100`, klucz → „Sprawdź i zapisz” (pokaże nazwę klienta). Tryb się jeszcze nie zmienia.
6. **Przełączenie:** „Wysyłaj tą drogą”, potem test na telefon. Przez dobę obserwuj `push_deliveries` (`status`, `error`) i `dc logs push-api`.
7. **Wycofanie:** w panelu „Bezpośrednio do Apple” → „Wysyłaj tą drogą”. Klucz .p8 zostaje w panelu do czasu, aż przekaźnik działa stabilnie.

Nowy klient (serwer innej organizacji): krok 3 z jego nazwą, `kill -HUP` procesu albo `dc --profile push restart push-api` po zmianie `clients.json`; odwołanie: `"enabled": false` w jego wpisie. Publiczny adres (`push.<domena>` w Caddyfile) dodajemy dopiero przy pierwszym takim kliencie.
