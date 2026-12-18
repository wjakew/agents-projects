#!/bin/sh
# Zrzuty do App Store: buduje testy UI, ustawia czysty pasek stanu i uruchamia StoreScreenshotTests
# na iPhonie 6,3" (1206 × 2622, wymagany rozmiar w App Store Connect) i iPadzie 13".
# Wynik: docs/app-store/screenshots/{iphone,ipad}/*.png.
# Zmienne: IPHONE_ID, IPAD_ID (UDID symulatorów; domyślnie pierwszy iPhone 17 albo 18 Pro
# i iPad Pro 13-inch z iOS 27). Zrzut 07-widgety wymaga widgetów dodanych raz ręcznie na ekranie startowym.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DERIVED="$ROOT/.build/DerivedData-store"
OUT="$ROOT/docs/app-store/screenshots"
TEST="agents-project-iosUITests/StoreScreenshotTests"

# Tylko symulatory z iOS 27 (cel wdrożenia aplikacji); starsze środowiska nie uruchomią testów.
udid() {
  xcrun simctl list devices available | awk '/^-- iOS /{ok = ($3 ~ /^27/)} ok' | grep -F "$1 (" | head -1 \
    | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/'
}
IPHONE_ID=${IPHONE_ID:-$(udid "iPhone 17 Pro")}
IPHONE_ID=${IPHONE_ID:-$(udid "iPhone 18 Pro")}
IPAD_ID=${IPAD_ID:-$(udid "iPad Pro 13-inch (M5)")}
[ -n "$IPHONE_ID" ] && [ -n "$IPAD_ID" ] || { echo "Brak symulatora: ustaw IPHONE_ID i IPAD_ID" >&2; exit 1; }

cd "$ROOT"
echo "Budowanie testów UI…"
xcodebuild build-for-testing -project agents-project-ios.xcodeproj -scheme agents-project-ios \
  -configuration Debug -destination "generic/platform=iOS Simulator" -derivedDataPath "$DERIVED" \
  -skipPackagePluginValidation -quiet
XCTESTRUN=$(ls "$DERIVED"/Build/Products/*.xctestrun | head -1)

boot() {
  xcrun simctl shutdown "$1" 2>/dev/null || true
  xcrun simctl boot "$1"
  xcrun simctl bootstatus "$1" -b >/dev/null
}

# Świeży start symulatora (bez tego runner testów czasem się nie łączy), polski język systemu
# (data na pasku stanu iPada) i pasek stanu 9:41.
prepare() {
  boot "$1"
  if [ "$(xcrun simctl spawn "$1" defaults read -g AppleLocale 2>/dev/null)" != "pl_PL" ]; then
    xcrun simctl spawn "$1" defaults write -g AppleLanguages -array pl-PL
    xcrun simctl spawn "$1" defaults write -g AppleLocale pl_PL
    boot "$1"
  fi
  xcrun simctl ui "$1" appearance light
  xcrun simctl status_bar "$1" override --time 9:41 --dataNetwork wifi --wifiMode active --wifiBars 3 \
    --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100
}

run() {
  xcodebuild test-without-building -xctestrun "$XCTESTRUN" -destination "id=$1" -only-testing:"$TEST" \
    -derivedDataPath "$DERIVED" -collect-test-diagnostics never -quiet
}

shoot() { # $1: UDID, $2: iphone|ipad
  dir="$OUT/$2"
  tmp=$(mktemp -d)
  echo "Zrzuty: $2 ($1)"
  prepare "$1"
  export TEST_RUNNER_AP_SCREENSHOT_DIR="$tmp"
  # „Failed to establish communication with the test runner”: restart symulatora i druga próba.
  if ! run "$1"; then
    echo "Ponowna próba po restarcie symulatora…"
    prepare "$1"
    run "$1"
  fi
  xcrun simctl status_bar "$1" clear
  mkdir -p "$dir"
  rm -f "$dir"/*.png
  for f in "$tmp"/"$2"-*.png; do mv "$f" "$dir/$(basename "$f" | sed "s/^$2-//")"; done
  rmdir "$tmp"
}

shoot "$IPHONE_ID" iphone
shoot "$IPAD_ID" ipad
echo "Gotowe: $OUT"
ls -l "$OUT"/iphone "$OUT"/ipad
