#!/usr/bin/env bash
# Czyści lokalne środowisko deweloperskie do stanu świeżej instalacji, jak pierwsze wdrożenie produkcji:
# usuwa kontenery i wolumeny z docker-compose.yml (Postgres, SeaweedFS; Redis i Mailpit nie mają wolumenów),
# pliki sterownika fs, uruchamia usługi od nowa i wykonuje migracje. Bez żadnego konta:
# pierwszego administratora tworzysz w przeglądarce (/welcome).
#   pnpm dev:reset          # pyta o potwierdzenie
#   pnpm dev:reset --yes    # bez pytania
# Zatrzymaj wcześniej API i web (pnpm dev), inaczej będą zgłaszać zerwane połączenia.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${1:-}" != "--yes" ]]; then
  read -r -p "Usunąć WSZYSTKIE lokalne dane deweloperskie (baza, pliki, kolejki, poczta)? [t/N] " ok
  [[ "$ok" == [tTyY]* ]] || { echo "Przerwano."; exit 1; }
fi

echo "→ Usuwam kontenery i wolumeny"
docker compose down -v --remove-orphans
# Pliki sterownika fs (STORAGE_DIR, domyślnie względem apps/api).
rm -rf apps/api/.data

echo "→ Uruchamiam Postgres, Redis, S3 i Mailpit"
docker compose up -d --wait

echo "→ Migracje"
node --env-file-if-exists=.env packages/db/dist/migrate-cli.js

echo "Gotowe. Uruchom pnpm dev i otwórz http://localhost:3000: kreator utworzy pierwszego administratora."
