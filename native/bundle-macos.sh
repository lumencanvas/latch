#!/usr/bin/env bash
# A `latch` binary inside an app bundle, for macOS's privacy prompts: macOS answers location to an
# app, and refuses a binary run bare from a terminal (measured on 12.7). Camera, microphone and
# screen recording work either way, but in a bundle they're asked for, and remembered, as LATCH's.
#
#   native/bundle-macos.sh <latch binary> <out dir>    makes <out dir>/LATCH Runner.app
#
# Run a flow through it with `open`, so the app is its own process in macOS's eyes:
#
#   open -W --stdout out.jsonl --stderr err.txt "LATCH Runner.app" --args run flow.latch --realtime
#
# The app is signed ad hoc (codesign -s -); a copy for other Macs wants a Developer ID and
# notarization.
set -euo pipefail

BIN=${1:?usage: native/bundle-macos.sh <latch binary> <out dir>}
OUT=${2:?usage: native/bundle-macos.sh <latch binary> <out dir>}
[ "$(uname -s)" = Darwin ] || { echo "bundle-macos: macOS only" >&2; exit 1; }
[ -x "$BIN" ] || { echo "bundle-macos: $BIN isn't an executable" >&2; exit 1; }

APP="$OUT/LATCH Runner.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp "$BIN" "$APP/Contents/MacOS/latch"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>design.latch.runner</string>
  <key>CFBundleName</key><string>LATCH Runner</string>
  <key>CFBundleExecutable</key><string>latch</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NSLocationUsageDescription</key><string>A flow's Location node asks where this computer is.</string>
  <key>NSLocationWhenInUseUsageDescription</key><string>A flow's Location node asks where this computer is.</string>
  <key>NSCameraUsageDescription</key><string>A flow's Webcam node shows the camera.</string>
  <key>NSMicrophoneUsageDescription</key><string>A flow's microphone nodes listen.</string>
</dict>
</plist>
PLIST
codesign -s - --force "$APP" >/dev/null
echo "bundle-macos: $APP"
