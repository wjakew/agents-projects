#!/usr/bin/env bash
# Odtworzenie bazy (i plików) z kopii w S3. docs/runbook.md#odtworzenie-z-kopii
#
#   ./scripts/restore.sh                    # test: najnowsza kopia do nowej bazy ap_restore_<data>, kontrola, usunięcie
#   ./scripts/restore.sh --keep             # test bez usuwania bazy testowej (do ręcznego sprawdzenia)
#   ./scripts/restore.sh --replace          # awaria: zatrzymuje aplikację i ZASTĘPUJE bazę produkcyjną
#   ./scripts/restore.sh --key db/20261209T021500Z.dump [--replace]
set -euo pipefail

ENV_FILE=${ENV_FILE:-.env.prod}
if [[ -f "$ENV_FILE" ]]; then set -a; source "$ENV_FILE"; set +a; fi
COMPOSE=${COMPOSE:-"docker compose -f docker-compose.prod.yml --env-file $ENV_FILE"}
WORK_ROOT=${BACKUP_WORK_DIR:-/var/tmp/ap-backup}
PG_EXEC=${PG_EXEC:-"$COMPOSE exec -T postgres"}
S3_ENV="-e BACKUP_S3_BUCKET -e BACKUP_S3_ENDPOINT -e BACKUP_S3_REGION -e BACKUP_S3_ACCESS_KEY -e BACKUP_S3_SECRET_KEY -e BACKUP_S3_FORCE_PATH_STYLE -e BACKUP_PASSPHRASE"
# Kontener działa z UID/GID wywołującego, bo katalog roboczy ma prawa 700.
S3_CLI=${S3_CLI:-"$COMPOSE run --rm --no-deps -T -u $(id -u):$(id -g) -v $WORK_ROOT:$WORK_ROOT $S3_ENV --entrypoint node api dist/cli/backup-s3.js"}
UPLOADS_UNTAR=${UPLOADS_UNTAR:-"$COMPOSE run --rm --no-deps -T --entrypoint tar api -C /data/uploads -xzf -"}
PGUSER_=${POSTGRES_USER:-ap}
PROD_DB=${POSTGRES_DB:-ap}

key="" mode=test keep=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --key) key=$2; shift 2 ;;
    --replace) mode=replace; shift ;;
    --keep) keep=1; shift ;;
    *) echo "Nieznana opcja: $1"; exit 2 ;;
  esac
done

started=$(date +%s)
mkdir -p "$WORK_ROOT" && chmod 700 "$WORK_ROOT"
work=$(mktemp -d "$WORK_ROOT/restore.XXXXXX")
trap 'rm -rf "$work"' EXIT
psql_() { $PG_EXEC psql -U "$PGUSER_" -v ON_ERROR_STOP=1 -qtA "$@"; }

[[ -n "$key" ]] || key=$($S3_CLI latest db/)
echo "Kopia: $key"
$S3_CLI get "$key" "$work/db.dump"
echo "  pobrano w $(( $(date +%s) - started )) s"

if [[ "$mode" == replace ]]; then
  read -r -p "To ZASTĄPI bazę $PROD_DB danymi z $key. Wpisz nazwę bazy, aby potwierdzić: " confirm
  [[ "$confirm" == "$PROD_DB" ]] || { echo "Przerwano"; exit 1; }
  $COMPOSE stop caddy web api worker
  target=$PROD_DB
  psql_ -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$target' and pid <> pg_backend_pid()" > /dev/null
  psql_ -d postgres -c "drop database if exists \"$target\""
else
  target="ap_restore_$(date -u +%Y%m%d%H%M%S)"
  # Nieudany test nie zostawia po sobie bazy.
  trap 'rm -rf "$work"; [[ $keep == 1 ]] || psql_ -d postgres -c "drop database if exists \"$target\"" > /dev/null 2>&1 || true' EXIT
fi
psql_ -d postgres -c "create database \"$target\""
# Rozszerzenia (pgcrypto, pg_trgm) tworzy archiwum; --no-owner: właścicielem zostaje bieżący użytkownik.
$PG_EXEC pg_restore -U "$PGUSER_" -d "$target" --no-owner --exit-on-error -j 1 < "$work/db.dump"
echo "  odtworzono bazę $target w $(( $(date +%s) - started )) s"

echo "Kontrola spójności:"
psql_ -d "$target" -c "
  select 'migracje: ' || count(*) from drizzle.__drizzle_migrations
  union all select 'osoby i agenci: ' || count(*) from principals
  union all select 'projekty: ' || count(*) from projects
  union all select 'zadania: ' || count(*) from tasks
  union all select 'notatki: ' || count(*) from notes
  union all select 'zdarzenia: ' || count(*) || ' (ostatnie #' || coalesce(max(seq), 0) || ', ' || coalesce(to_char(max(at) at time zone 'UTC', 'YYYY-MM-DD HH24:MI'), '-') || ' UTC)' from events
"
# Dziennik zdarzeń musi być ciągły po stronie dispatchera: kursor nie może wyprzedzać danych.
psql_ -d "$target" -c "select case when coalesce((select last_seq from dispatch_state where name = 'outbox'), 0) <= coalesce((select max(seq) from events), 0) then 'kursor dispatchera: OK' else 'kursor dispatchera: POZA DANYMI' end"

if [[ "$mode" == replace ]]; then
  files_key="uploads/$(basename "$key" .dump).tar.gz"
  if [[ "${STORAGE_DRIVER:-fs}" == "fs" ]] && $S3_CLI list uploads/ | grep -q "$files_key"; then
    echo "Pliki: $files_key"
    $S3_CLI get "$files_key" "$work/uploads.tar.gz"
    $UPLOADS_UNTAR < "$work/uploads.tar.gz"
  fi
  $COMPOSE up -d
  echo "Aplikacja uruchomiona. Sprawdź: curl -fsS https://\$DOMAIN/api/v1/health/ready"
elif [[ "$keep" == 0 ]]; then
  psql_ -d postgres -c "drop database \"$target\""
  echo "  baza testowa usunięta"
else
  echo "  baza testowa zostaje: $target (usuń: drop database \"$target\")"
fi
echo "Czas odtworzenia: $(( $(date +%s) - started )) s"
