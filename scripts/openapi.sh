#!/bin/sh
# Odświeża kontrakt aplikacji (ADR-025) z serwera w monorepo. Klient Swift generuje się przy budowaniu APNetworking.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/Packages/APKit/Sources/APNetworking/openapi.json"
cd "$ROOT/../apps/api"
pnpm openapi:export -- --out "$OUT"
node "$ROOT/scripts/openapi-nullable.mjs" "$OUT"
