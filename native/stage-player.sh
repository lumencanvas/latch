#!/usr/bin/env bash
# The native player as the desktop app ships it, into native/player/ (git-ignored):
#
#   native/player/latch[.exe]             `latch`, with every host this system has
#   native/player/runtime/<library>/...   what it opens at run time (native/fetch-runtime.sh)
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
FEATURES=window,audio,ble,gamepad,hid,camera
case "$(uname -s)" in
  Darwin)
    # The speech and location hosts are macOS's so far.
    FEATURES=$FEATURES,screen,speech,location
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

for library in onnxruntime mediapipe ffmpeg retro; do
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
du -sh player | sed 's/^/stage-player: /'
