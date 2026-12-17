#!/bin/sh
# Testy pakietu APKit i budowanie aplikacji w symulatorze. Zmienne: SIM (nazwa symulatora), SNAPSHOT_RECORD=1.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SIM=${SIM:-"iPhone 17 Pro"}
# SIM_ID (UDID) wybiera konkretny symulator, gdy kilka ma tę samą nazwę.
DEST=${SIM_ID:+"id=$SIM_ID"}
DEST=${DEST:-"platform=iOS Simulator,name=$SIM"}
DERIVED="$ROOT/.build/DerivedData"
cd "$ROOT/Packages/APKit"
SNAPSHOT_RECORD=${SNAPSHOT_RECORD:-} TEST_RUNNER_SNAPSHOT_RECORD=${SNAPSHOT_RECORD:-} \
  xcodebuild test -scheme APKit-Package -destination "$DEST" -derivedDataPath "$DERIVED" \
  -skipPackagePluginValidation -quiet \
  -test-timeouts-enabled YES -maximum-test-execution-time-allowance 60
cd "$ROOT"
xcodebuild build -project agents-project-ios.xcodeproj -scheme agents-project-ios -destination "$DEST" \
  -derivedDataPath "$DERIVED" -skipPackagePluginValidation -quiet
echo "Testy i budowanie: OK ($SIM)"
