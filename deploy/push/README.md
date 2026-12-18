# Przekaźnik push na tym serwerze

Katalog montowany tylko do odczytu w kontenerze `push-api` (profil `push` w `docker-compose.prod.yml`) jako `/run/push`. Pliki poza tym README nie trafiają do repozytorium.

- `apns-key.p8`: klucz APNs wydawcy aplikacji (Apple Developer → Keys).
- `clients.json`: klienci przekaźnika, wpisy z `node dist/cli.js client:create <nazwa>`.

Oba pliki należą do użytkownika kontenera: `chown 1000:1000 deploy/push/* && chmod 600 deploy/push/*`.

Procedura wdrożenia i wycofania: `docs/runbook.md`, sekcja „Przekaźnik push”.
