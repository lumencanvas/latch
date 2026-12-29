#!/usr/bin/env bash
# The native player as the desktop app ships it, into native/player/ (git-ignored):
#
#   native/player/latch[.exe]             `latch`, with every host this system has
#   native/player/runtime/<library>/...   what it opens at run time (native/fetch-runtime.sh)
#
# On a Mac both are inside `native/player/LATCH Player.app`, which an exported show is a copy of.
#
#   native/stage-player.sh                build and gather it
#   native/stage-player.sh --no-build     gather around the target/release/latch there is
#
# electron-forge copies the folder into the app's Resources when it's there (forge.config.ts), and
# Play natively runs it (src/main/player.ts). A library with no build for this system is left out,
# and said: `latch` then answers its nodes with how to get it.
set -euo pipefail
cd "$(dirname "$0")"

EXE=latch
FEATURES=window,audio,ble,gamepad,hid,camera,location,speech
case "$(uname -s)" in
  Darwin)
    FEATURES=$FEATURES,screen
    export MACOSX_DEPLOYMENT_TARGET=${MACOSX_DEPLOYMENT_TARGET:-12.0} ;;
  MINGW* | MSYS* | CYGWIN*)
    EXE=latch.exe
    FEATURES=$FEATURES,screen ;;
  # Without `screen` on Linux: it builds against a newer PipeWire than Ubuntu 22.04's, and a build
  # on a newer Ubuntu wouldn't start on that or on Debian 12.
esac

if [ "${1:-}" != --no-build ]; then
  # --keep-going: a system it doesn't build on yet says everything that stops it, in one run.
  cargo build --locked --release --keep-going -p latch-cli --features "$FEATURES"
fi

rm -rf player
mkdir -p player/runtime
cp "target/release/$EXE" player/
case "$(uname -s)" in
  # Local symbols only; the signature covers what was stripped, so it's made again.
  Darwin) strip -x "player/$EXE" && codesign --force --sign - "player/$EXE" ;;
  Linux) strip "player/$EXE" ;;
esac

for library in onnxruntime mediapipe ffmpeg retro zonos3; do
  # The folders under runtime/ are named for the library.
  folder=$library
  [ "$library" = mediapipe ] && folder=libmediapipe
  code=0
  [ -d "runtime/$folder" ] || ./fetch-runtime.sh "$library" || code=$?
  case $code in
    0) cp -R "runtime/$folder" player/runtime/ ;;
    3) echo "stage-player: without $library" >&2 ;;
    # A player must not ship without a library there is a build of.
    *) echo "stage-player: $library didn't arrive" >&2; exit 1 ;;
  esac
done

# Off a Mac, cameras are filmed by FFmpeg's input for the system's (latch-host-media's `camera`).
input=
case "$(uname -s)" in
  Linux) input=v4l2 ;;
  MINGW* | MSYS* | CYGWIN*) input=dshow ;;
esac
ffmpeg=$(find player/runtime -type f \( -name ffmpeg -o -name ffmpeg.exe \) | head -1)
if [ -n "$input" ] && [ -n "$ffmpeg" ]; then
  devices=$("$ffmpeg" -hide_banner -devices)
  if ! grep -qw "$input" <<<"$devices"; then
    echo "stage-player: this FFmpeg can't film with a camera: it has no $input" >&2
    exit 1
  fi
fi

# Headers are for building against it.
rm -rf player/runtime/libmediapipe/*/include

# The Mac's app. An export puts the show in it and leaves out the libraries its flow doesn't use, after
# it's signed (native/sign-player.sh, for a release; here for this Mac only). A signature lets both be:
# it covers neither Contents/PkgInfo, where the show goes (crates/latch-cli/src/packed.rs), nor whether a
# `.lproj` folder is there, which is a language's in other apps and a library's in this one.
if [ "$(uname -s)" = Darwin ]; then
  contents="player/LATCH Player.app/Contents"
  mkdir -p "$contents/MacOS" "$contents/Resources/runtime"
  mv player/latch "$contents/MacOS/"
  for library in player/runtime/*/; do mv "$library" "$contents/Resources/runtime/$(basename "$library").lproj"; done
  rmdir player/runtime
  cp ../public/icon.icns "$contents/Resources/"
  printf 'APPL????' > "$contents/PkgInfo"
  sed 's/@ID@/design.latch.player/; s/@NAME@/LATCH Player/' export/Info.plist > "$contents/Info.plist"
  version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' ../package.json)
  plutil -replace CFBundleShortVersionString -string "$version" "$contents/Info.plist"
  codesign --force --sign - "player/LATCH Player.app"
fi
du -sh player | sed 's/^/stage-player: /'
