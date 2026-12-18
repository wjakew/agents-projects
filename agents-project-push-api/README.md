# agents-project-push-api

Przekaźnik push wydawcy aplikacji Agents Project na iOS (ADR-031 w `docs/architektura.html`). Trzyma klucz APNs (.p8) wydawcy i wysyła powiadomienia do Apple w imieniu instancji Agents Project. Instancja nie dostaje klucza .p8: ma tylko adres przekaźnika i swój klucz klienta `ap_rly_…`, które administrator wpisuje w **Administracja → Aplikacja mobilna → Powiadomienia → Przez przekaźnik push**.

Usługa jest osobnym projektem (własny `package.json` i lockfile, poza workspace pnpm), tak jak `agents-project-ios`. Klient APNs `src/apns.ts` to kopia `apps/api/src/mobile/apns.ts` i zmienia się razem z nim.

## Jak działa

- Instancja tworzy powiadomienie, a jej worker wysyła wiadomość APNs (token, środowisko, treść) do `POST /v1/push`.
- Przekaźnik sprawdza klucz klienta, limit i dane, podpisuje token dostawcy kluczem .p8 i wysyła do Apple przez HTTP/2.
- Odpowiedź ma ten sam kształt co wynik klienta APNs w instancji (`ApnsResult`), więc ponawianie, usuwanie nieważnych tokenów i błędy klucza działają tam tak samo jak przy wysyłce bezpośredniej.
- Topic (Bundle ID) zawsze ustala przekaźnik: klient nie może wysłać powiadomienia do innej aplikacji.
- Logi zawierają klienta, wynik i 12 znaków skrótu SHA-256 tokenu. Nigdy nie zawierają treści powiadomienia, całego tokenu ani klucza.

## API

Wszystkie błędy mają format `application/problem+json`.

| Metoda i ścieżka | Klucz | Opis                                                                                               |
| ---------------- | ----- | -------------------------------------------------------------------------------------------------- |
| `GET /v1/health` | nie   | `{ "ok": true }`                                                                                   |
| `GET /v1/whoami` | tak   | `{ "client": "<nazwa>", "bundleId": "<topic>" }`: panel instancji sprawdza nim klucz przed zapisem |
| `POST /v1/push`  | tak   | Wysyłka jednego powiadomienia na jedno urządzenie                                                  |

Klucz: nagłówek `Authorization: Bearer ap_rly_…`. Brak klucza, zły albo wyłączony klucz to `401`.

`POST /v1/push`:

```json
{
  "token": "<token urządzenia, 64–200 znaków hex>",
  "environment": "sandbox | production",
  "payload": { "aps": { "alert": { "title": "…", "body": "…" } } },
  "apnsId": "<UUID, opcjonalnie>",
  "expiration": 1766000000,
  "collapseId": "<do 64 znaków, opcjonalnie>"
}
```

Odpowiedź `200`: `{ "ok": true, "apnsId": "…" }` albo `{ "ok": false, "status": 410, "reason": "Unregistered", "retryable": false, "dropToken": true, "credentialError": false }`.

Inne odpowiedzi: `400` przy złych danych (także treść ponad 4096 bajtów), `429` z `Retry-After: 60` po przekroczeniu limitu klienta (instancja ponowi).

## Konfiguracja

| Zmienna             | Opis                                                                       |
| ------------------- | -------------------------------------------------------------------------- |
| `APNS_KEY_P8_FILE`  | Plik .p8 (zalecane); alternatywnie treść PEM w `APNS_KEY_P8`               |
| `APNS_KEY_ID`       | Key ID klucza .p8                                                          |
| `APNS_TEAM_ID`      | Team ID konta Apple Developer                                              |
| `APNS_BUNDLE_ID`    | Bundle ID aplikacji (topic APNs)                                           |
| `PUSH_KEY_PEPPER`   | Sekret do skrótów kluczy klientów, min. 32 znaki; zmiana unieważnia klucze |
| `PUSH_CLIENTS_FILE` | Plik JSON z klientami                                                      |
| `PORT`              | Domyślnie `4100`                                                           |
| `APNS_ORIGIN`       | Tylko testy (lokalna atrapa APNs); na produkcji przekaźnik nie wystartuje  |

Przekaźnik sprawdza konfigurację i klucz .p8 przy starcie i kończy pracę z opisem błędu.

## Klienci

Klienci są w pliku JSON (wzór: `clients.example.json`). Pola: `id`, `name`, `keyHash` (HMAC-SHA256 klucza z `PUSH_KEY_PEPPER`), `enabled`, `ratePerMinute` (domyślnie 600). Plik nie zawiera samych kluczy.

Nowy klient:

```bash
PUSH_KEY_PEPPER=… node dist/cli.js client:create "Nazwa instancji"
```

CLI wypisuje klucz (tylko raz, przekaż go administratorowi instancji bezpiecznym kanałem) i wpis do pliku. Po zmianie pliku wyślij `SIGHUP` albo zrestartuj przekaźnik. Błędny plik przy przeładowaniu zostawia poprzednią listę. Odwołanie klienta: `"enabled": false` i przeładowanie.

## Wdrożenie

Na serwerze Pakumi przekaźnik działa w `docker-compose.prod.yml` repozytorium w profilu `push`, tylko w sieci Dockera (`http://push-api:4100`). Pliki są w `deploy/push/`. Procedura krok po kroku i wycofanie: `docs/runbook.md`, sekcja 11. Publiczny adres (np. `push.<domena>` w Caddy) dodajemy przy pierwszym kliencie spoza Pakumi.

## Rozwój

```bash
npm ci
npm run build
npm test        # atrapa APNs HTTP/2, bez sieci
npm run lint
```
