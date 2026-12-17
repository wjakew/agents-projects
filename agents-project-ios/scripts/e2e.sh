#!/usr/bin/env bash
# Testy end-to-end aplikacji na prawdziwym serwerze z monorepo, od czystej bazy (przed każdym wydaniem):
# Postgres i Redis w osobnym projekcie Docker Compose („ap-e2e”, inne porty, baza w tmpfs), migracje,
# konto testowe z losowym hasłem i TOTP, dane z seedu, klucz aplikacji, propozycja agenta, API na localhost,
# potem test UI EndToEndTests w symulatorze. Na końcu wszystko jest zatrzymywane i usuwane.
#
#   scripts/e2e.sh            # pełny przebieg
#   scripts/e2e.sh serve      # tylko serwer z danymi (do pisania testów); Ctrl+C zatrzymuje
#
# Zmienne: SIM_ID (UDID symulatora) albo SIM (nazwa, domyślnie „iPhone 17 Pro”), AP_MONOREPO (ścieżka monorepo;
# domyślnie pierwszy katalog wyżej z apps/api), AP_E2E_API_PORT (54100), AP_E2E_PG_PORT (55433),
# AP_E2E_REDIS_PORT (56380), AP_E2E_SKIP_SERVER_BUILD=1 (bez budowania monorepo), AP_E2E_SKIP_APP_BUILD=1.
# Dane logowania powstają przy każdym uruchomieniu i trafiają tylko do .build/e2e/env (chmod 600).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
MODE=${1:-test}

find_monorepo() {
  local dir=$ROOT
  while [[ "$dir" != "/" ]]; do
    dir=$(dirname "$dir")
    [[ -f "$dir/apps/api/package.json" && -f "$dir/scripts/seed-dev.mjs" ]] && { echo "$dir"; return; }
  done
  return 1
}
MONOREPO=${AP_MONOREPO:-$(find_monorepo)} || { echo "Nie znaleziono monorepo: ustaw AP_MONOREPO" >&2; exit 1; }
export AP_E2E_PG_PORT=${AP_E2E_PG_PORT:-55433}
export AP_E2E_REDIS_PORT=${AP_E2E_REDIS_PORT:-56380}
API_PORT=${AP_E2E_API_PORT:-54100}
API="http://localhost:$API_PORT"
WORK="$ROOT/.build/e2e"
DERIVED="$ROOT/.build/DerivedData-e2e"
SIM=${SIM:-"iPhone 17 Pro"}
DEST=${SIM_ID:+"id=$SIM_ID"}
DEST=${DEST:-"platform=iOS Simulator,name=$SIM"}
COMPOSE=(docker compose -p ap-e2e -f "$MONOREPO/docker-compose.yml" -f "$ROOT/scripts/e2e/compose.yml")
PNPM=(corepack pnpm)

API_PID=
cleanup() {
  local status=$?
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
    wait "$API_PID" 2>/dev/null || true
  fi
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$WORK/env"
  echo "→ Serwer testowy zatrzymany"
  exit "$status"
}
trap cleanup EXIT
# Ctrl+C w trybie serve to zwykłe zakończenie.
if [[ "$MODE" == "serve" ]]; then trap 'exit 0' INT TERM; else trap 'exit 130' INT TERM; fi

mkdir -p "$WORK"
rm -rf "$WORK/uploads" "$WORK/env"

# Port API musi być wolny: inaczej test rozmawiałby z innym serwerem.
if lsof -nP -iTCP:"$API_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $API_PORT jest zajęty (AP_E2E_API_PORT)" >&2
  exit 1
fi

if [[ -z "${AP_E2E_SKIP_SERVER_BUILD:-}" ]]; then
  echo "→ Budowanie serwera w $MONOREPO"
  (cd "$MONOREPO" && "${PNPM[@]}" install --frozen-lockfile --silent \
    && "${PNPM[@]}" --filter @ap/shared --filter @ap/db --filter @ap/api build >"$WORK/build.log" 2>&1) \
    || { echo "Budowanie serwera nie powiodło się: $WORK/build.log" >&2; exit 1; }
fi

echo "→ Postgres i Redis (projekt ap-e2e, porty $AP_E2E_PG_PORT i $AP_E2E_REDIS_PORT)"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
"${COMPOSE[@]}" up -d --wait postgres redis >/dev/null 2>&1

# Środowisko serwera podane wprost: .env dewelopera nie jest czytany.
export NODE_ENV=development
export DATABASE_URL="postgres://ap:ap@127.0.0.1:$AP_E2E_PG_PORT/ap"
export REDIS_URL="redis://127.0.0.1:$AP_E2E_REDIS_PORT"
export REDIS_PREFIX=ap-e2e
export API_PORT
export WEB_ORIGIN=$API
export COOKIE_SECURE=false
export API_KEY_PEPPER="e2e-only-pepper-$(openssl rand -hex 16)"
export STORAGE_DRIVER=fs
export STORAGE_DIR="$WORK/uploads"
export SMTP_URL="smtp://127.0.0.1:9"
export RUN_WORKER=true
export AUTH_RATE_LIMIT=100

echo "→ Migracje"
node "$MONOREPO/packages/db/dist/migrate-cli.js" >/dev/null

echo "→ Konto testowe"
export AP_E2E_EMAIL="e2e-$(openssl rand -hex 3)@example.com"
export AP_E2E_PASSWORD="E2e-$(openssl rand -base64 18 | tr -d '/+=')"
(cd "$MONOREPO/apps/api" && ADMIN_PASSWORD=$AP_E2E_PASSWORD node dist/cli/create-admin.js \
  --email "$AP_E2E_EMAIL" --name "Anna Testowa" >/dev/null)

echo "→ API na $API"
(cd "$MONOREPO/apps/api" && exec node dist/main.js) >"$WORK/api.log" 2>&1 &
API_PID=$!
for _ in $(seq 1 60); do
  curl -fsS "$API/api/v1/health" >/dev/null 2>&1 && break
  kill -0 "$API_PID" 2>/dev/null || { echo "API nie wystartowało: $WORK/api.log" >&2; exit 1; }
  sleep 1
done
curl -fsS "$API/api/v1/health" >/dev/null || { echo "API nie odpowiada: $WORK/api.log" >&2; exit 1; }

echo "→ Dane testowe"
AP_E2E_API=$API AP_MONOREPO=$MONOREPO AP_E2E_ENV_OUT="$WORK/env" node "$ROOT/scripts/e2e/setup.mjs"

if [[ "$MODE" == "serve" ]]; then
  echo "Serwer działa: $API. Zmienne testu: $WORK/env. Ctrl+C kończy."
  wait "$API_PID"
  exit 0
fi

cd "$ROOT"
if [[ -z "${AP_E2E_SKIP_APP_BUILD:-}" ]]; then
  echo "→ Budowanie aplikacji i testów UI"
  xcodebuild build-for-testing -project agents-project-ios.xcodeproj -scheme agents-project-ios \
    -destination "$DEST" -derivedDataPath "$DERIVED" -skipPackagePluginValidation -quiet
fi

# Świeżo uruchomiony symulator: po budowaniu runner testów czasem nie nawiązuje połączenia.
if [[ -n "${SIM_ID:-}" ]]; then
  xcrun simctl shutdown "$SIM_ID" >/dev/null 2>&1 || true
  xcrun simctl boot "$SIM_ID"
  xcrun simctl bootstatus "$SIM_ID" -b >/dev/null
fi

echo "→ Testy UI (EndToEndTests)"
# Zmienne z prefiksem TEST_RUNNER_ trafiają do procesu testów UI bez prefiksu.
set -a
# shellcheck disable=SC1091
source "$WORK/env"
set +a
for name in $(sed -n 's/^\(AP_E2E_[A-Z_]*\)=.*/\1/p' "$WORK/env"); do
  [[ "$name" == AP_E2E_AGENT_KEY ]] || export "TEST_RUNNER_$name=${!name}"
done
xcodebuild test-without-building -project agents-project-ios.xcodeproj -scheme agents-project-ios \
  -destination "$DEST" -derivedDataPath "$DERIVED" -skipPackagePluginValidation \
  -collect-test-diagnostics never -only-testing:agents-project-iosUITests/EndToEndTests \
  -resultBundlePath "$WORK/EndToEnd-$(date +%Y%m%d-%H%M%S).xcresult" \
  2>&1 | tee "$WORK/test.log" | grep -E "^Test (Case|Suite)|error:|\*\* TEST" || true
grep -q "\*\* TEST EXECUTE SUCCEEDED \*\*\|\*\* TEST SUCCEEDED \*\*" "$WORK/test.log" \
  || { echo "Testy UI nie przeszły: $WORK/test.log" >&2; exit 1; }
grep -q "Test Case .*EndToEndTests.*passed" "$WORK/test.log" \
  || { echo "Test EndToEndTests nie został wykonany (pominięty?): $WORK/test.log" >&2; exit 1; }
AP_E2E_API=$API node "$ROOT/scripts/e2e/verify.mjs"
echo "Testy end-to-end: OK"
