#!/usr/bin/env bash
# Kopia zapasowa Agents Project: pg_dump bazy + pliki (sterownik fs) do S3, szyfrowane, z retencją.
# Uruchamiana z cron na serwerze, w katalogu repozytorium (docs/runbook.md#backup):
#   15 2 * * *  cd /opt/agents-project && ./scripts/backup.sh >> /var/log/ap-backup.log 2>&1
# Zmienne (z .env.prod): BACKUP_S3_*, BACKUP_PASSPHRASE, BACKUP_RETENTION_DAYS (domyślnie 30), STORAGE_DRIVER.
set -euo pipefail

ENV_FILE=${ENV_FILE:-.env.prod}
if [[ -f "$ENV_FILE" ]]; then set -a; source "$ENV_FILE"; set +a; fi
COMPOSE=${COMPOSE:-"docker compose -f docker-compose.prod.yml --env-file $ENV_FILE"}
WORK_ROOT=${BACKUP_WORK_DIR:-/var/tmp/ap-backup}
TEXTFILE_DIR=${METRICS_TEXTFILE_DIR:-/var/lib/node_exporter/textfile}
RETENTION=${BACKUP_RETENTION_DAYS:-30}
# Polecenia można podmienić (test odtworzenia na środowisku dev): PG_EXEC, S3_CLI, UPLOADS_TAR.
PG_EXEC=${PG_EXEC:-"$COMPOSE exec -T postgres"}
S3_ENV="-e BACKUP_S3_BUCKET -e BACKUP_S3_ENDPOINT -e BACKUP_S3_REGION -e BACKUP_S3_ACCESS_KEY -e BACKUP_S3_SECRET_KEY -e BACKUP_S3_FORCE_PATH_STYLE -e BACKUP_PASSPHRASE"
# Kontener działa z UID/GID wywołującego, bo katalog roboczy ma prawa 700.
S3_CLI=${S3_CLI:-"$COMPOSE run --rm --no-deps -T -u $(id -u):$(id -g) -v $WORK_ROOT:$WORK_ROOT $S3_ENV --entrypoint node api dist/cli/backup-s3.js"}
UPLOADS_TAR=${UPLOADS_TAR:-"$COMPOSE exec -T api tar -C /data/uploads -czf - ."}

started=$(date +%s)
stamp=$(date -u +%Y%m%dT%H%M%SZ)
work="$WORK_ROOT/$stamp"
mkdir -p "$work"
chmod 700 "$WORK_ROOT"

metrics() { # status, rozmiar
  [[ -d "$TEXTFILE_DIR" ]] || return 0
  local f="$TEXTFILE_DIR/ap_backup.prom"
  {
    echo "# HELP ap_backup_last_status 0 = ostatni backup udany, 1 = błąd"
    echo "# TYPE ap_backup_last_status gauge"
    echo "ap_backup_last_status $1"
    echo "# TYPE ap_backup_last_run_timestamp_seconds gauge"
    echo "ap_backup_last_run_timestamp_seconds $(date +%s)"
    echo "# TYPE ap_backup_last_duration_seconds gauge"
    echo "ap_backup_last_duration_seconds $(( $(date +%s) - started ))"
    if [[ "$1" == 0 ]]; then
      echo "# TYPE ap_backup_last_success_timestamp_seconds gauge"
      echo "ap_backup_last_success_timestamp_seconds $(date +%s)"
      echo "# TYPE ap_backup_last_size_bytes gauge"
      echo "ap_backup_last_size_bytes $2"
    elif [[ -f "$f" ]]; then
      grep -E '^ap_backup_last_(success_timestamp|size)' "$f" || true
    fi
  } > "$f.tmp" && mv "$f.tmp" "$f"
}
fail() { echo "BŁĄD backupu ($stamp) w linii $1"; metrics 1; rm -rf "$work"; }
trap 'fail $LINENO' ERR

echo "[$stamp] Zrzut bazy"
# -Fc: format własny (kompresja, równoległe i wybiórcze odtwarzanie). Spójna migawka w jednej transakcji.
$PG_EXEC pg_dump -U "${POSTGRES_USER:-ap}" -d "${POSTGRES_DB:-ap}" -Fc -Z 6 --no-owner > "$work/db.dump"
# Kontrola: plik da się odczytać jako archiwum pg_dump.
$PG_EXEC pg_restore --list < "$work/db.dump" > /dev/null
size=$(wc -c < "$work/db.dump" | tr -d ' ')
echo "  baza: $size B"
$S3_CLI put "$work/db.dump" "db/$stamp.dump"

if [[ "${STORAGE_DRIVER:-fs}" == "fs" ]]; then
  echo "[$stamp] Pliki (wolumen uploads)"
  $UPLOADS_TAR > "$work/uploads.tar.gz"
  size=$(( size + $(wc -c < "$work/uploads.tar.gz" | tr -d ' ') ))
  $S3_CLI put "$work/uploads.tar.gz" "uploads/$stamp.tar.gz"
else
  echo "  pliki w S3 ($STORAGE_DRIVER): wersjonowanie i replikacja bucketu po stronie dostawcy"
fi

$S3_CLI prune db/ "$RETENTION"
$S3_CLI prune uploads/ "$RETENTION"
rm -rf "$work"
metrics 0 "$size"
echo "[$stamp] Gotowe w $(( $(date +%s) - started )) s"
