#!/usr/bin/env bash
# Signs the Mac's player app (native/stage-player.sh makes it) as a registered developer's and has Apple
# notarize it, so every show exported from it opens on any Mac:
#
#   native/sign-player.sh "native/player/LATCH Player.app"
#
# The release runs it, with APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID, and the Developer ID
# Application certificate in the keychain. SIGN_AS names another identity.
set -euo pipefail
APP=${1:?usage: native/sign-player.sh <LATCH Player.app>}
SIGN_AS=${SIGN_AS:-Developer ID Application}
# What the desktop app is allowed: the player uses the same devices.
ENTITLEMENTS=$(cd "$(dirname "$0")/.." && pwd)/src/main/entitlements.mac.plist

sign() { codesign --force --timestamp --options runtime --sign "$SIGN_AS" "$@"; }
# From the inside out: the app's signature covers its libraries'.
find "$APP/Contents/Resources" -type f | while read -r file; do
  case $(file -b "$file") in
    *Mach-O*executable*) sign --entitlements "$ENTITLEMENTS" "$file" ;;
    *Mach-O*) sign "$file" ;;
  esac
done
sign --entitlements "$ENTITLEMENTS" "$APP"

upload=$(mktemp -d)
trap 'rm -rf "$upload"' EXIT
ditto -c -k --keepParent "$APP" "$upload/player.zip"
xcrun notarytool submit "$upload/player.zip" --wait \
  --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID"
# It fails when Apple refused it.
xcrun stapler staple "$APP"
codesign --verify --deep --strict "$APP"
spctl --assess --verbose=2 "$APP"
