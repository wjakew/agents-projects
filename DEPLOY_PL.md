[English](DEPLOY.md) · **Polski**

# Wdrożenie Agents Project

Kompletny przewodnik po instalacji Agents Project na własnym serwerze: od pustej maszyny, przez TLS, pocztę i pliki, po monitoring, kopie zapasowe, aktualizacje i odtworzenie po awarii.

> [!NOTE]
> Ten dokument opisuje **jak wdrożyć** aplikację. Procedury dla dyżurnego (co zrobić przy każdym alercie, incydent bezpieczeństwa, rotacja sekretów) są w [runbooku](docs/runbook.md), a obsługa aplikacji (użytkownicy, agenci, klucze) w [podręczniku administratora](docs/podrecznik-administratora.md).

## Spis treści

- [Przegląd](#przegląd)
- [Wymagania](#wymagania)
- [Szybki start (TL;DR)](#szybki-start-tldr)
- [Instalacja krok po kroku](#instalacja-krok-po-kroku)
  - [1. Przygotowanie serwera](#1-przygotowanie-serwera)
  - [2. Kod aplikacji](#2-kod-aplikacji)
  - [3. Konfiguracja i sekrety](#3-konfiguracja-i-sekrety)
  - [4. DNS i TLS](#4-dns-i-tls)
  - [5. Uruchomienie](#5-uruchomienie)
  - [6. Pierwszy administrator](#6-pierwszy-administrator)
  - [7. Weryfikacja](#7-weryfikacja)
- [Konfiguracja: pełna lista zmiennych](#konfiguracja-pełna-lista-zmiennych)
- [Pliki: dysk albo S3](#pliki-dysk-albo-s3)
- [Poczta](#poczta)
- [Reverse proxy i sieć](#reverse-proxy-i-sieć)
- [Przekaźnik push (opcjonalnie)](#przekaźnik-push-opcjonalnie)
- [Monitoring i obserwowalność](#monitoring-i-obserwowalność)
- [Kopie zapasowe i odtwarzanie](#kopie-zapasowe-i-odtwarzanie)
- [Aktualizacja i wycofanie wersji](#aktualizacja-i-wycofanie-wersji)
- [Skalowanie i wydajność](#skalowanie-i-wydajność)
- [Utwardzenie: lista kontrolna](#utwardzenie-lista-kontrolna)
- [Rozwiązywanie problemów](#rozwiązywanie-problemów)
- [Dodatek: obrazy Docker](#dodatek-obrazy-docker)

---

## Przegląd

Produkcja to jeden serwer z Docker Compose. Wszystkie obrazy budują się z repozytorium i nie zależą od dostawcy chmury.

```mermaid
flowchart LR
  U[Przeglądarka] -->|HTTPS| C
  AG[Agenci AI<br/>REST · MCP · SSE] -->|HTTPS + klucz API| C
  subgraph Serwer["Serwer (docker compose)"]
    C[caddy<br/>TLS, HSTS] -->|/*| W[web<br/>Next.js 15]
    C -->|/api/v1/stream<br/>/api/v1/mcp| A
    W -->|/api/*| A[api<br/>NestJS 11]
    A --> PG[(postgres 17)]
    A --> R[(redis 7)]
    WK[worker<br/>outbox, webhooki, cron] --> PG
    WK --> R
    M[migrate<br/>jednorazowo] --> PG
  end
  WK -->|webhooki HTTPS| EXT[Systemy agentów]
  A -->|SMTP| MAIL[Serwer poczty]
```

| Kontener   | Obraz / źródło                | Rola                                                                 | Trwałe dane           |
| ---------- | ----------------------------- | -------------------------------------------------------------------- | --------------------- |
| `caddy`    | `caddy:2-alpine`              | TLS z Let's Encrypt, HSTS, kompresja, proxy. Jedyne porty: 80 i 443  | `caddy_data`          |
| `web`      | `apps/web/Dockerfile`         | Interfejs (Next.js standalone); `/api/*` przekazuje do `api`         | brak                  |
| `api`      | `apps/api/Dockerfile`         | REST `/api/v1`, SSE, serwer MCP, OpenAPI `/api/v1/docs`              | `uploads` (przy `fs`) |
| `worker`   | ten sam obraz co `api`        | Outbox zdarzeń, webhooki (BullMQ), sprzątanie kosza, e-maile         | brak                  |
| `migrate`  | ten sam obraz co `api`        | Migracje SQL przy każdym starcie; `api` i `worker` czekają na koniec | brak                  |
| `postgres` | `postgres:17-alpine`          | Baza danych, dziennik zdarzeń (`events`)                             | `pgdata`              |
| `redis`    | `redis:7-alpine` (AOF, hasło) | Kolejki, pub/sub SSE, limity zapytań                                 | `redisdata`           |

Opcjonalny stos monitoringu (`docker-compose.observability.yml`) dokłada Prometheusa, Alertmanagera, Grafanę, Jaegera, GlitchTip i eksportery. Opis w sekcji [Monitoring](#monitoring-i-obserwowalność).

## Wymagania

| Zasób             | Minimum                                     | Z monitoringiem    | Uwagi                                               |
| ----------------- | ------------------------------------------- | ------------------ | --------------------------------------------------- |
| CPU               | 2 vCPU                                      | 2–4 vCPU           | Budowa obrazów na serwerze jest najcięższym krokiem |
| RAM               | 4 GB                                        | 8 GB               |                                                     |
| Dysk              | 40 GB SSD                                   | 60 GB SSD          | Plus miejsce na pliki przy `STORAGE_DRIVER=fs`      |
| System            | Linux x86_64 albo arm64                     |                    | Np. Ubuntu 24.04 LTS, Debian 12                     |
| Oprogramowanie    | Docker Engine 24+, Compose v2, git, openssl |                    |                                                     |
| Sieć              | Publiczny IP, porty 80 i 443                |                    | Port 80 jest potrzebny do wydania certyfikatu       |
| Usługi zewnętrzne | Domena, serwer SMTP                         | Bucket S3 na kopie | S3/R2 na pliki jest opcjonalny                      |

Docelowa wydajność na takim serwerze: **p95 API < 200 ms przy 25 równoległych agentach** (zmierzone 45,6 ms, zob. [testy obciążeniowe](docs/testy-obciazeniowe.md)).

## Szybki start (TL;DR)

Dla osób, które znają Dockera. Każdy krok jest rozpisany niżej.

```bash
git clone <adres-repozytorium> /opt/agents-project && cd /opt/agents-project
git checkout v1.0.0
cp .env.prod.example .env.prod && chmod 600 .env.prod
# uzupełnij .env.prod: DOMAIN, POSTGRES_PASSWORD, REDIS_PASSWORD, API_KEY_PEPPER, SMTP_URL, MAIL_FROM
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api \
  node dist/cli/create-admin.js --email admin@firma.pl --name "Imię Nazwisko"
curl -fsS https://<DOMAIN>/api/v1/health/ready
```

## Instalacja krok po kroku

### 1. Przygotowanie serwera

1. Zainstaluj Docker Engine i plugin Compose według [oficjalnej instrukcji](https://docs.docker.com/engine/install/) dla Twojej dystrybucji. Sprawdź: `docker compose version`.
2. Firewall: otwarte tylko **22** (SSH), **80** i **443**. Przykład dla `ufw`:

   ```bash
   sudo ufw default deny incoming && sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
   ```

   > [!WARNING]
   > Docker publikuje porty z pominięciem reguł `ufw`. Plik produkcyjny celowo publikuje tylko porty Caddy, a panele monitoringu słuchają wyłącznie na `127.0.0.1`. Nie dodawaj `ports:` do `postgres` ani `redis`.

3. SSH: logowanie tylko kluczem (`PasswordAuthentication no`), bez logowania roota.
4. Włącz automatyczne aktualizacje bezpieczeństwa systemu (np. `unattended-upgrades`).

### 2. Kod aplikacji

```bash
sudo mkdir -p /opt/agents-project && sudo chown "$USER" /opt/agents-project
git clone <adres-repozytorium> /opt/agents-project
cd /opt/agents-project
git fetch --tags && git checkout v1.0.0   # zawsze wdrażaj otagowane wydanie, nie gałąź main
```

### 3. Konfiguracja i sekrety

```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
```

Wygeneruj każdy sekret osobno (format hex jest bezpieczny w adresach URL i YAML):

```bash
for v in POSTGRES_PASSWORD REDIS_PASSWORD API_KEY_PEPPER BACKUP_PASSPHRASE; do echo "$v=$(openssl rand -hex 32)"; done
```

Minimalny zestaw do uruchomienia:

| Zmienna             | Przykład                               | Opis                                                    |
| ------------------- | -------------------------------------- | ------------------------------------------------------- |
| `DOMAIN`            | `ap.firma.pl`                          | Domena aplikacji; Caddy wyda dla niej certyfikat        |
| `POSTGRES_PASSWORD` | `openssl rand -hex 32`                 | Hasło bazy                                              |
| `REDIS_PASSWORD`    | `openssl rand -hex 32`                 | Hasło Redisa                                            |
| `API_KEY_PEPPER`    | `openssl rand -hex 32` (min. 32 znaki) | HMAC kluczy API i szyfrowanie sekretów webhooków i TOTP |
| `SMTP_URL`          | `smtps://user:haslo@smtp.firma.pl:465` | Poczta: zaproszenia, reset hasła, powiadomienia         |
| `MAIL_FROM`         | `"Agents Project <no-reply@firma.pl>"` | Nadawca wiadomości                                      |

> [!CAUTION]
> **`API_KEY_PEPPER` i `BACKUP_PASSPHRASE` zapisz także w sejfie haseł poza serwerem.** Zmiana albo utrata peppera unieważnia wszystkie klucze API agentów, sekrety webhooków i weryfikację dwuetapową użytkowników. Bez hasła backupu kopie zapasowe są bezużyteczne.

Pełna lista zmiennych: [Konfiguracja](#konfiguracja-pełna-lista-zmiennych).

### 4. DNS i TLS

1. Utwórz rekord `A` (i `AAAA`, jeśli serwer ma IPv6) dla `DOMAIN` wskazujący na serwer. Ustaw **TTL 300 s**: przy odtwarzaniu serwera przełączysz ruch w kilka minut.
2. Sprawdź propagację: `dig +short ap.firma.pl`.
3. Certyfikat wydaje i odnawia Caddy automatycznie (Let's Encrypt, wyzwanie HTTP-01 na porcie 80). Konfiguracja jest w [`Caddyfile`](Caddyfile): HSTS na rok, kompresja zstd/gzip, a `/api/v1/stream` (SSE) i `/api/v1/mcp` trafiają prosto do API bez buforowania.

### 5. Uruchomienie

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Kolejność startu jest wymuszona przez `depends_on`: `postgres` i `redis` (healthcheck) → `migrate` (musi zakończyć się sukcesem) → `api` i `worker` → `web` → `caddy`. Pierwsza budowa obrazów trwa 5–15 minut.

Postęp i logi:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
docker compose -f docker-compose.prod.yml --env-file .env.prod logs -f migrate api worker caddy
```

Wygodny alias (używany także w runbooku):

```bash
alias dc='docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml --env-file .env.prod'
```

### 6. Pierwszy administrator

Utwórz konto od razu po starcie, z wiersza poleceń:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm api \
  node dist/cli/create-admin.js --email admin@firma.pl --name "Imię Nazwisko"
```

Hasło jest brane z `ADMIN_PASSWORD` (jeśli przekażesz `-e ADMIN_PASSWORD=…`) albo generowane i wypisywane jeden raz. Przy pierwszym logowaniu administrator, jak każdy użytkownik, włącza weryfikację dwuetapową (TOTP) i zapisuje kody zapasowe.

> [!IMPORTANT]
> Dopóki baza jest pusta, aplikacja pokazuje kreator pierwszego administratora pod `/welcome`, a po utworzeniu pierwszego konta zamyka go na stałe. Kreator może wymagać tokenu `SETUP_TOKEN`, ale obecny `docker-compose.prod.yml` **nie przekazuje tej zmiennej** do kontenera `api`. Dlatego utwórz administratora poleceniem powyżej zaraz po starcie, zanim udostępnisz adres innym. Jeśli wolisz kreator, dopisz `SETUP_TOKEN: ${SETUP_TOKEN}` do sekcji `environment` usługi `api` i ustaw w `.env.prod` wartość co najmniej 8 znaków.

Kolejne osoby dodajesz już w aplikacji: **Administracja → Użytkownicy** (zaproszenie e-mailem albo konto z hasłem tymczasowym).

### 7. Weryfikacja

```bash
curl -fsS https://ap.firma.pl/api/v1/health          # żywotność
curl -fsS https://ap.firma.pl/api/v1/health/ready    # gotowość: {"database":true,"redis":true,...}
curl -sI http://ap.firma.pl | head -1                # oczekiwane przekierowanie na https
```

Potem w przeglądarce: logowanie, konfiguracja TOTP, utworzenie projektu i zadania, wysłanie zaproszenia testowego (sprawdź też folder spam). Dokumentacja API powinna działać pod `https://ap.firma.pl/api/v1/docs`.

Pełna lista kontrolna przed udostępnieniem użytkownikom: [podręcznik administratora](docs/podrecznik-administratora.md#lista-kontrolna-uruchomienia).

## Konfiguracja: pełna lista zmiennych

Zmienne czyta `docker-compose.prod.yml` z `.env.prod` i przekazuje do kontenerów `api` i `worker`. Wzorzec z komentarzami: [`.env.prod.example`](.env.prod.example).

### Aplikacja

| Zmienna                  | Domyślnie                                        | Wymagana | Opis                                                                                          |
| ------------------------ | ------------------------------------------------ | :------: | --------------------------------------------------------------------------------------------- |
| `DOMAIN`                 |                                                  |    ✅    | Domena; z niej powstaje `WEB_ORIGIN=https://$DOMAIN` (ochrona CSRF) i certyfikat Caddy        |
| `APP_VERSION`            | `1.0.0`                                          |          | Wersja w metrykach, śladach i GlitchTip                                                       |
| `POSTGRES_PASSWORD`      |                                                  |    ✅    | Hasło użytkownika `ap` w Postgresie                                                           |
| `REDIS_PASSWORD`         |                                                  |    ✅    | Hasło Redisa                                                                                  |
| `API_KEY_PEPPER`         |                                                  |    ✅    | Min. 32 znaki. HMAC kluczy API, kodów zapasowych; klucz szyfrowania sekretów webhooków i TOTP |
| `SMTP_URL`               |                                                  |    ✅    | `smtp://` albo `smtps://user:haslo@host:port`                                                 |
| `MAIL_FROM`              | `Agents Project <no-reply@agents-project.local>` |          | Nadawca                                                                                       |
| `SESSION_TTL_DAYS`       | `14`                                             |          | Wygaśnięcie sesji po bezczynności (dni)                                                       |
| `SESSION_MAX_DAYS`       | `30`                                             |          | Bezwzględny limit sesji od zalogowania (dni)                                                  |
| `AGENT_RATE_LIMIT`       | `120`                                            |          | Żądania na minutę na klucz API                                                                |
| `AGENT_WRITE_RATE_LIMIT` | `30`                                             |          | Zapisy na minutę na klucz API                                                                 |
| `AGENT_IP_RATE_LIMIT`    | `3000`                                           |          | Żądania na minutę ze wszystkich kluczy z jednego adresu IP                                    |

### Pliki

| Zmienna                          | Domyślnie        | Opis                                                                  |
| -------------------------------- | ---------------- | --------------------------------------------------------------------- |
| `STORAGE_DRIVER`                 | `fs`             | `fs`: wolumen `uploads`; `s3`: dowolne S3 (AWS, R2, MinIO, SeaweedFS) |
| `S3_ENDPOINT`                    |                  | Np. `https://<konto>.r2.cloudflarestorage.com`                        |
| `S3_BUCKET`                      | `agents-project` |                                                                       |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` |                  | Dane dostępu do bucketu                                               |

### Kopie zapasowe (`scripts/backup.sh`)

| Zmienna                                                      | Domyślnie | Opis                                                     |
| ------------------------------------------------------------ | --------- | -------------------------------------------------------- |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET` |           | Osobny bucket, najlepiej u innego dostawcy niż serwer    |
| `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`               |           |                                                          |
| `BACKUP_S3_FORCE_PATH_STYLE`                                 | `false`   | `true` dla MinIO i części dostawców S3                   |
| `BACKUP_PASSPHRASE`                                          |           | Hasło szyfrowania AES-256-GCM. **Kopia w sejfie haseł.** |
| `BACKUP_RETENTION_DAYS`                                      | `30`      | Najnowsza kopia nie jest usuwana nigdy                   |

### Monitoring (puste = wyłączone)

| Zmienna                                                                   | Wartość z `docker-compose.observability.yml` | Opis                                  |
| ------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------- |
| `METRICS_PORT`                                                            | `9464`                                       | Metryki Prometheus z `api` i `worker` |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                             | `http://jaeger:4318`                         | Ślady OpenTelemetry                   |
| `SENTRY_DSN`                                                              | `http://<klucz>@glitchtip:8000/<id>`         | Błędy do GlitchTip (Sentry SDK)       |
| `GRAFANA_ADMIN_PASSWORD`, `GLITCHTIP_DB_PASSWORD`, `GLITCHTIP_SECRET_KEY` |                                              | Sekrety stosu monitoringu             |

### Zmienne zaawansowane

Te wartości mają bezpieczne ustawienia domyślne w kodzie ([`apps/api/src/config.ts`](apps/api/src/config.ts)). `docker-compose.prod.yml` ich nie przekazuje; żeby je zmienić, dopisz je do `environment` usług `api` i `worker`.

| Zmienna                  | Domyślnie                          | Opis                                                            |
| ------------------------ | ---------------------------------- | --------------------------------------------------------------- |
| `SETUP_TOKEN`            | brak                               | Token wymagany przez kreator `/welcome` (min. 8 znaków)         |
| `AUTH_RATE_LIMIT`        | `10`                               | Próby logowania, resetu i zaproszeń na minutę z jednego IP      |
| `LOGIN_LOCKOUT_ATTEMPTS` | `10`                               | Nieudane logowania przed 15-minutową blokadą konta              |
| `TRUST_PROXY`            | `loopback, linklocal, uniquelocal` | Którym proxy ufać przy odczycie IP klienta (`X-Forwarded-For`)  |
| `WEBHOOK_ALLOW_PRIVATE`  | `false` na produkcji               | Zezwala na webhooki do adresów prywatnych (tylko sieci zaufane) |
| `REDIS_PREFIX`           | `ap`                               | Prefiks kluczy Redisa (wiele instancji na jednym Redisie)       |
| `WEBHOOK_TIMEOUT_MS`     | `10000`                            | Limit czasu jednego dostarczenia webhooka                       |

## Pliki: dysk albo S3

- **`fs` (domyślnie)**: pliki leżą na wolumenie `uploads`, wspólnym dla `api` i `worker`. Najprostsze; `scripts/backup.sh` archiwizuje wolumen razem z bazą.
- **`s3`**: dowolna usługa zgodna z S3. Ustaw `STORAGE_DRIVER=s3` i zmienne `S3_*`. W buckecie **włącz wersjonowanie** i regułę usuwania starych wersji (np. po 30 dniach): to jest kopia zapasowa plików, bo `backup.sh` przy S3 kopiuje tylko bazę.

Pliki są zawsze serwowane przez API po sprawdzeniu uprawnień; bucket nie musi (i nie powinien) być publiczny. Limit jednego pliku: 25 MB.

## Poczta

Aplikacja wysyła: zaproszenia (link ważny 72 h), reset hasła (1 h), podsumowania nieprzeczytanych powiadomień i przypomnienia o wygasających kluczach API. Wymagania:

- `SMTP_URL` z TLS (`smtps://…:465` albo `smtp://…:587` ze STARTTLS u dostawcy).
- Domena nadawcy z poprawnymi rekordami **SPF, DKIM i DMARC**, inaczej wiadomości trafią do spamu.
- Test: zaproś siebie na drugi adres i sprawdź, czy link działa.

## Reverse proxy i sieć

Domyślnie Caddy z repozytorium kończy TLS i jest jedynym punktem wejścia. Jeśli masz już własne proxy (Nginx, Traefik, load balancer), usuń usługę `caddy` i skieruj ruch na `web:3000` oraz bezpośrednio na `api:4000` dla ścieżek strumieniowych. Wymagania:

| Ścieżka                           | Cel        | Wymaganie                                                             |
| --------------------------------- | ---------- | --------------------------------------------------------------------- |
| `/api/v1/stream`                  | `api:4000` | SSE: wyłączone buforowanie i kompresja, długi timeout odczytu (≥ 1 h) |
| `/api/v1/mcp`                     | `api:4000` | Streamable HTTP: wyłączone buforowanie                                |
| `/*` (reszta, łącznie z `/api/*`) | `web:3000` | Zwykłe proxy; Next.js przekazuje `/api/*` do API                      |

Przykład dla Nginx:

```nginx
location ~ ^/api/v1/(stream|mcp)$ {
    proxy_pass http://api:4000;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
    gzip off;
}
location / {
    proxy_pass http://web:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 30m;
}
```

Dalsze uwagi:

- Ustaw nagłówek `Strict-Transport-Security` i przekierowanie HTTP → HTTPS. Ciasteczka sesji mają flagę `Secure` (`COOKIE_SECURE=true`).
- Adres IP klienta jest brany z `X-Forwarded-For` tylko od zaufanych proxy (`TRUST_PROXY`). Proxy spoza sieci prywatnej trzeba dopisać, inaczej limity logowania i listy dozwolonych IP kluczy będą widzieć adres proxy.
- Żądania zmieniające dane muszą mieć nagłówek `Origin` zgodny z `https://$DOMAIN`. Aplikacja pod inną domeną albo ścieżką niż `DOMAIN` nie zadziała.

## Przekaźnik push (opcjonalnie)

Powiadomienia push mogą iść do Apple bezpośrednio z serwera (klucz .p8 w panelu, domyślnie) albo przez przekaźnik push wydawcy aplikacji, `agents-project-push-api` (ADR-031). Przekaźnik prowadzi wydawca (Pakumi). Serwer innej organizacji dostaje od wydawcy tylko adres i klucz `ap_rly_` i wpisuje je w **Administracja → Aplikacja mobilna → Powiadomienia → Przez przekaźnik push**.

Na serwerze wydawcy przekaźnik działa w tym samym `docker-compose.prod.yml`, w profilu `push`, bez portów na zewnątrz (`http://push-api:4100` w sieci Dockera). Zwykłe `dc up -d --build` go nie buduje i nie uruchamia.

| Zmienna (`.env.prod`) | Opis                                                                   |
| --------------------- | ---------------------------------------------------------------------- |
| `PUSH_APNS_KEY_ID`    | Key ID klucza .p8 wydawcy                                              |
| `PUSH_APNS_TEAM_ID`   | Team ID konta Apple Developer wydawcy                                  |
| `PUSH_APNS_BUNDLE_ID` | Bundle ID aplikacji (topic APNs; klient przekaźnika go nie wybiera)    |
| `PUSH_KEY_PEPPER`     | `openssl rand -base64 48`; zmiana unieważnia wszystkie klucze klientów |

Pliki w `deploy/push/` (poza repozytorium, `chown 1000:1000`, `chmod 600`): `apns-key.p8` i `clients.json`. Uruchomienie, klucz dla klienta i przełączenie krok po kroku: [runbook, sekcja 11](docs/runbook.md#przekaznik-push).

## Monitoring i obserwowalność

Stos działa w całości na serwerze, bez usług zewnętrznych:

| Narzędzie    | Do czego                                                                     | Adres (po tunelu SSH)  |
| ------------ | ---------------------------------------------------------------------------- | ---------------------- |
| Grafana      | Dashboard „Agents Project”: p95, ruch, błędy, outbox, webhooki, Postgres     | http://localhost:3001  |
| Prometheus   | Metryki i 12 reguł alertów ([`alerts.yml`](deploy/observability/alerts.yml)) | http://localhost:9090  |
| Alertmanager | Powiadomienia e-mail o alertach, wyciszenia                                  | http://localhost:9093  |
| Jaeger       | Ślady żądań (API → Postgres/Redis)                                           | http://localhost:16686 |
| GlitchTip    | Błędy 500 i nieudane zadania workera ze stosami                              | http://localhost:8001  |

Instalacja:

1. Alertmanager: skopiuj wzorzec i uzupełnij SMTP i odbiorcę:

   ```bash
   cp deploy/observability/alertmanager.example.yml deploy/observability/alertmanager.yml
   printf '%s' 'haslo-smtp' > deploy/observability/smtp_password && chmod 600 deploy/observability/smtp_password
   sudo mkdir -p /var/lib/node_exporter/textfile    # metryki stanu backupu
   ```

2. W `.env.prod` ustaw `METRICS_PORT=9464`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318` i sekrety Grafany oraz GlitchTip.
3. Start obu plików Compose:

   ```bash
   docker compose -f docker-compose.prod.yml -f docker-compose.observability.yml --env-file .env.prod up -d --build
   ```

4. Tunel do paneli (wszystkie słuchają tylko na `127.0.0.1` serwera):

   ```bash
   ssh -L 3001:localhost:3001 -L 8001:localhost:8001 -L 9090:localhost:9090 -L 9093:localhost:9093 -L 16686:localhost:16686 admin@serwer
   ```

5. GlitchTip: utwórz administratora (`dc exec glitchtip ./manage.py createsuperuser`), organizację i projekt Node, a DSN wpisz jako `SENTRY_DSN=http://<klucz>@glitchtip:8000/<id>`. Potem `dc up -d api worker`.
6. Test alertów: `dc exec alertmanager amtool alert add test severity=warning --alertmanager.url=http://localhost:9093`.

Do GlitchTip i śladów nie trafiają ciasteczka, nagłówki `Authorization`, treść żądań ani parametry SQL. Co robić przy każdym alercie: [runbook, sekcja Alerty](docs/runbook.md#alerty).

Endpointy zdrowia do zewnętrznego monitoringu dostępności (np. Uptime Kuma, Better Stack):

| Endpoint                   | Znaczenie                                                |
| -------------------------- | -------------------------------------------------------- |
| `GET /api/v1/health`       | Proces API żyje (używa go `HEALTHCHECK` obrazu)          |
| `GET /api/v1/health/ready` | Gotowość: baza i Redis; 503 z polem `checks` przy awarii |

## Kopie zapasowe i odtwarzanie

Cele: **RPO 24 h** (codzienna kopia), **RTO 4 h** (odtworzenie całego serwera).

[`scripts/backup.sh`](scripts/backup.sh) wykonuje `pg_dump` (spójna migawka) i, przy `STORAGE_DRIVER=fs`, archiwum plików; szyfruje je AES-256-GCM, wysyła do `BACKUP_S3_BUCKET`, stosuje retencję i zapisuje metryki dla alertów `BrakSwiezegoBackupu` i `BackupNieudany`.

```bash
# cron roota, codziennie o 02:15
15 2 * * * cd /opt/agents-project && ./scripts/backup.sh >> /var/log/ap-backup.log 2>&1
```

Uruchom pierwszą kopię ręcznie i **od razu wykonaj test odtworzenia**:

```bash
./scripts/backup.sh
./scripts/restore.sh            # najnowsza kopia do bazy tymczasowej, kontrola, usunięcie
```

| Polecenie                                                 | Efekt                                                                   |
| --------------------------------------------------------- | ----------------------------------------------------------------------- |
| `./scripts/restore.sh`                                    | Test: odtworzenie do `ap_restore_<data>`, kontrola liczności, usunięcie |
| `./scripts/restore.sh --keep`                             | Test bez usuwania bazy testowej                                         |
| `./scripts/restore.sh --replace`                          | Awaria: zatrzymuje aplikację i **zastępuje bazę produkcyjną**           |
| `./scripts/restore.sh --key db/<znacznik>.dump --replace` | Odtworzenie konkretnej kopii                                            |

Zmierzone czasy (baza 1,4 GB, 2 mln zdarzeń): kopia 7 s, odtworzenie z kontrolą 21 s. Test odtworzenia wykonuj co miesiąc, a pełne ćwiczenie odtworzenia serwera co pół roku. Procedura DR krok po kroku: [runbook, sekcja 7](docs/runbook.md#odtworzenie-serwera).

## Aktualizacja i wycofanie wersji

```bash
cd /opt/agents-project
./scripts/backup.sh                             # świeża kopia przed migracjami
git fetch --tags && git checkout v1.0.1
APP_VERSION=1.0.1 dc up -d --build              # migrate uruchomi się przed api i worker
curl -fsS https://$DOMAIN/api/v1/health/ready
docker image prune -f                           # stare obrazy
```

Po wydaniu przez 15 minut obserwuj panel Grafany (błędy 5xx, p95) i GlitchTip. Krótka przerwa przy przełączaniu kontenerów (kilka sekund) jest normalna; przeglądarki i agenci odnawiają połączenia SSE same, a `Last-Event-ID` odtwarza pominięte zdarzenia.

**Wycofanie.** Migracje bazy działają tylko „w przód”:

- wydanie **bez zmian schematu**: `git checkout <poprzedni-tag> && dc up -d --build`;
- wydanie **ze zmianami schematu**: poprzednia wersja kodu i odtworzenie kopii sprzed wydania (`./scripts/restore.sh --key db/<znacznik>.dump --replace`). Zmiany od czasu kopii przepadną; decyzję podejmuje właściciel produktu.

## Skalowanie i wydajność

- Jeden serwer 2 vCPU / 4 GB obsługuje docelowe obciążenie (25 agentów, p95 45,6 ms). Pierwszym krokiem przy wzroście jest większa maszyna.
- `api` jest bezstanowe (sesje w Postgresie, pub/sub w Redisie), więc można uruchomić kilka replik za load balancerem. `worker` uruchamiaj w **jednej** instancji (dispatcher outboxu i zadania cykliczne).
- Ruch agentów kontrolujesz limitami per klucz (`AGENT_*_RATE_LIMIT`) i statystykami w **Administracja → Agenci**.
- Postgres: przy większych bazach dostosuj `shared_buffers` i `work_mem` (np. `command: postgres -c shared_buffers=1GB`) i rozważ zarządzaną bazę albo archiwizację WAL (mniejsze RPO).
- Pliki na S3 odciążają dysk serwera i upraszczają przeniesienie na inną maszynę.

## Utwardzenie: lista kontrolna

- [ ] Wdrożony otagowany release, nie gałąź `main`.
- [ ] `.env.prod` ma prawa `600`; sekrety losowe; `API_KEY_PEPPER` i `BACKUP_PASSPHRASE` w sejfie haseł.
- [ ] Firewall: tylko 22, 80, 443; SSH tylko kluczem.
- [ ] Pierwszy administrator utworzony przez CLI zaraz po starcie (kreator `/welcome` zamknięty).
- [ ] HTTPS z ważnym certyfikatem, HTTP przekierowuje na HTTPS, HSTS aktywny.
- [ ] Poczta z SPF/DKIM/DMARC; zaproszenie testowe dociera.
- [ ] Backup w cron, test odtworzenia wykonany i zapisany w [dzienniku](docs/podrecznik-administratora.md#dziennik-testów-odtworzenia).
- [ ] Monitoring działa, alert testowy dotarł e-mailem.
- [ ] Agenci mają minimalne uprawnienia, właściwy zakres i klucze z terminem ważności.
- [ ] Comiesięczne aktualizacje obrazów bazowych i zależności (`pnpm audit`).

Szczegóły mechanizmów bezpieczeństwa i wyniki przeglądu OWASP ASVS L2: [docs/bezpieczenstwo.md](docs/bezpieczenstwo.md).

## Rozwiązywanie problemów

| Objaw                                                   | Przyczyna i rozwiązanie                                                                                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ustaw POSTGRES_PASSWORD` (albo inna zmienna) przy `up` | Brak wymaganej zmiennej w `.env.prod`, albo pominięte `--env-file .env.prod`                                                                                                         |
| Caddy nie wydaje certyfikatu                            | DNS nie wskazuje jeszcze na serwer albo port 80 jest zablokowany. `dc logs caddy`                                                                                                    |
| `migrate` kończy się błędem, `api` nie startuje         | `dc logs migrate`. Najczęściej złe hasło bazy po zmianie `POSTGRES_PASSWORD` przy istniejącym wolumenie (hasło zmienia się w psql, zob. [rotacja](docs/runbook.md#rotacja-sekretow)) |
| `API_KEY_PEPPER musi mieć co najmniej 32 znaki`         | Wygeneruj dłuższy sekret: `openssl rand -hex 32`                                                                                                                                     |
| Logowanie zwraca 403 przy zapisie danych                | Nagłówek `Origin` nie zgadza się z `https://$DOMAIN`: aplikacja jest otwierana pod innym adresem albo proxy go przepisuje                                                            |
| Tablica nie odświeża się na żywo                        | Proxy buforuje `/api/v1/stream`; zob. [Reverse proxy](#reverse-proxy-i-sieć). Sprawdź też, czy działa `worker`                                                                       |
| Webhooki nie wychodzą                                   | `dc logs worker`; odbiorca musi mieć publiczny adres `https://` (adresy prywatne są blokowane)                                                                                       |
| `/api/v1/health/ready` zwraca 503                       | Pole `checks` wskaże bazę albo Redis; procedury w [runbooku](docs/runbook.md#alerty)                                                                                                 |
| E-maile nie dochodzą                                    | `dc logs api \| grep -i mail`, poprawność `SMTP_URL`, rekordy SPF/DKIM                                                                                                               |
| Brak miejsca na dysku                                   | `docker system df`, `docker image prune -a`, `docker builder prune`. Nigdy nie usuwaj wolumenów `pgdata`, `uploads`, `redisdata`                                                     |

## Dodatek: obrazy Docker

Obrazy budują się z katalogu głównego repozytorium (monorepo pnpm + Turborepo):

```bash
docker build -f apps/api/Dockerfile -t agents-project/api:1.0.0 .
docker build -f apps/web/Dockerfile --build-arg API_INTERNAL_URL=http://api:4000 -t agents-project/web:1.0.0 .
```

- Wieloetapowe buildy na `node:22-alpine`, uruchamiane jako użytkownik `node` (nie root).
- `api` zawiera tylko zależności produkcyjne (`pnpm deploy --prod`) i `HEALTHCHECK` na `/api/v1/health`; ten sam obraz uruchamia `worker` (`node dist/worker.js`) i migracje.
- `web` to tryb `standalone` Next.js. **`API_INTERNAL_URL` jest wpisywany w obraz podczas budowania** (rewrites), więc zmiana adresu API wymaga przebudowy.
- Obrazy budują się na serwerze podczas `dc up -d --build`. Aby wdrażać gotowe obrazy z rejestru, zbuduj je i wypchnij ręcznie, zastąp w `docker-compose.prod.yml` sekcje `build:` polami `image:` (np. `ghcr.io/<org>/agents-project-api:1.0.0`) i wykonuj `dc pull && dc up -d`.

Repozytorium nie ma CI/CD ([ADR-021](docs/architektura.html)). Przed wydaniem uruchom lokalnie `pnpm lint`, `pnpm build`, `pnpm typecheck` i `pnpm test` (testy API na prawdziwym Postgresie przez Testcontainers, wymagają Dockera).
