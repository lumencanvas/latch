#!/usr/bin/env bash
# The libraries a native host loads at run time, into native/runtime/ (git-ignored):
#
#   native/fetch-runtime.sh               all of them
#   native/fetch-runtime.sh mediapipe     libmediapipe only
#   native/fetch-runtime.sh onnxruntime   ONNX Runtime only
#   native/fetch-runtime.sh ffmpeg        FFmpeg only
#   native/fetch-runtime.sh retro         the emulator's libretro cores only
#
# libmediapipe: MediaPipe's C task API (vision: face, hand, pose, gesture, holistic, object,
# segmenters, image classifier and embedder; audio: classifier and embedder), built from source
# with OpenCV by .github/workflows/libmediapipe.yml, for macOS 12 and later on Apple Silicon and
# for Linux on x86_64 and arm64 (a Raspberry Pi 4 or 5). It goes to
# runtime/libmediapipe/<platform>/, with its headers and licences.
#
# The build is the artifact of one workflow run, pinned below with the hashes it printed, so this
# needs `gh` signed in to a GitHub account that can read the repository. Artifacts last 90 days:
# this run's go on 2027-03-21. A new run (Actions, libmediapipe, Run workflow) means a new RUN and
# new hashes, from the run's "Package" step.
#
# ONNX Runtime: Microsoft's release build (MIT), pinned with the sha256 GitHub publishes for each
# asset, to runtime/onnxruntime/<platform>/ with its licence and notices. On macOS a second copy
# goes to macos12/, pointed at a small library (crates/latch-host-ai/compat/macos12.c, built
# here with the system's clang) that adds the two pieces of libc++ the release calls and macOS 12
# lacks; latch-host-ai loads that copy only on such a macOS.
#
# FFmpeg (latch-host-media: FFmpeg's nodes, Record Video and Audio, Video Player): for Linux and
# Windows, BtbN's static GPL build of FFmpeg 8.1.3 (with libx264, libvpx, libopus), the builds
# FFmpeg's download page lists, from a month's last autobuild, which BtbN keeps for two years (this
# one until about 2028-11), pinned with the sha256 GitHub publishes. For a Mac with Apple Silicon,
# native/build-ffmpeg.sh's build from a run of .github/workflows/ffmpeg.yml (an artifact, as
# libmediapipe's). To runtime/ffmpeg/<platform>/ with its licence. Without it, latch-host-media
# uses the PATH's ffmpeg.
#
# The emulator's libretro cores (latch-host-retro): native/build-cores.sh's builds from a run of
# .github/workflows/cores.yml, for macOS arm64, Linux x86_64 and Linux arm64, each file pinned by
# its sum. To runtime/retro/<platform>/.
set -euo pipefail
cd "$(dirname "$0")"

WHAT=${1:-all}

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

fetch_mediapipe() {
  local REPO=lumencanvas/latch
  # MediaPipe v1.3.0 (dd1d0716a979), OpenCV 4.10.0.
  RUN=50709251050

  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      PLATFORM=macos-arm64
      SUMS="a8c30f455fce2e229ec6873105f41505df406be84bdeef829e912c297edead75  libmediapipe_tasks_audio.dylib
ae92462b58db212f3184e50951179aaf3332fbfcaf94a2c947ca21329117d644  libmediapipe_tasks_vision.dylib" ;;
    Linux-x86_64)
      PLATFORM=linux-x86_64
      SUMS="03904742e3aa3279d50e09e44ae5dfbe6f82d02200bfc4a564574301e4fa1a08  libmediapipe_tasks_audio.so
1088e083c862eef39b67ca5b3bf7ad9580cb53873621f9e4113bab4038bc1f1e  libmediapipe_tasks_vision.so" ;;
    Linux-aarch64 | Linux-arm64)
      PLATFORM=linux-arm64
      SUMS="6cd585c9b824dda202c34fe6dc1be7974659e495508c45db21825bd1700c360b  libmediapipe_tasks_audio.so
065b1e40aecf0b02858f8e3664a5ac5c52644b14768a5e6c7d55a438cd859bb0  libmediapipe_tasks_vision.so" ;;
    *)
      echo "fetch-runtime: no libmediapipe build for $(uname -s) $(uname -m)" >&2
      return 1 ;;
  esac

  DEST=runtime/libmediapipe/$PLATFORM
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT

  echo "fetch-runtime: libmediapipe-$PLATFORM from run $RUN"
  gh run download "$RUN" -R "$REPO" -n "libmediapipe-$PLATFORM" -D "$tmp"

  echo "$SUMS" | while read -r sum file; do
    got=$(sha256 "$tmp/$file")
    if [ "$got" != "$sum" ]; then
      echo "fetch-runtime: $file is $got, not the pinned $sum" >&2
      exit 1
    fi
  done

  rm -rf "$DEST"
  mkdir -p "$(dirname "$DEST")"
  mv "$tmp" "$DEST"
  trap - EXIT
  chmod 755 "$DEST"
  echo "fetch-runtime: $DEST ($(cat "$DEST/VERSION" | head -1))"
}

# ONNX Runtime 1.26.0 (latch-host-ai's runtime::VERSION).
ORT=1.26.0

fetch_onnxruntime() {
  local asset sum platform lib
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      asset=onnxruntime-osx-arm64-$ORT.tgz platform=macos-arm64 lib=libonnxruntime.$ORT.dylib
      sum=7a1280bbb1701ea514f71828765237e7896e0f2e1cd332f1f70dbd5c3e33aca3 ;;
    Linux-x86_64)
      asset=onnxruntime-linux-x64-$ORT.tgz platform=linux-x86_64 lib=libonnxruntime.so.$ORT
      sum=1254da24fb389cf39dc0ff3451ab48301740ffbfcbaf646849df92f80ee92c57 ;;
    Linux-aarch64 | Linux-arm64)
      asset=onnxruntime-linux-aarch64-$ORT.tgz platform=linux-arm64 lib=libonnxruntime.so.$ORT
      sum=34ff1c2d0f12e2cf3d33a0c5f82e39792e1d581fbd6968fd7c30d173654be01a ;;
    *)
      echo "fetch-runtime: no ONNX Runtime build for $(uname -s) $(uname -m) here" >&2
      return 1 ;;
  esac
  local dest=runtime/onnxruntime/$platform tmp
  tmp=$(mktemp -d)
  echo "fetch-runtime: $asset"
  curl -fsSL -o "$tmp/$asset" "https://github.com/microsoft/onnxruntime/releases/download/v$ORT/$asset"
  local got
  got=$(sha256 "$tmp/$asset")
  if [ "$got" != "$sum" ]; then
    echo "fetch-runtime: $asset is $got, not the pinned $sum" >&2
    rm -rf "$tmp"
    return 1
  fi
  tar xzf "$tmp/$asset" -C "$tmp"
  local root=$tmp/${asset%.tgz}
  rm -rf "$dest"
  mkdir -p "$dest"
  cp "$root/lib/$lib" "$root/LICENSE" "$root/ThirdPartyNotices.txt" "$dest/"
  echo "$ORT" > "$dest/VERSION"
  if [ "$platform" = macos-arm64 ]; then
    mkdir -p "$dest/macos12"
    clang -dynamiclib -O2 -mmacosx-version-min=12.0 -o "$dest/macos12/libcxxshim.dylib" \
      crates/latch-host-ai/compat/macos12.c -Wl,-reexport-lc++ -install_name @loader_path/libcxxshim.dylib
    cp "$root/lib/$lib" "$dest/macos12/"
    install_name_tool -change /usr/lib/libc++.1.dylib @loader_path/libcxxshim.dylib "$dest/macos12/$lib" 2>/dev/null
    codesign -f -s - "$dest/macos12/$lib" 2>/dev/null
  fi
  rm -rf "$tmp"
  echo "fetch-runtime: $dest ($ORT)"
}

FFMPEG_TAG=autobuild-2026-11-30-12-45
FFMPEG_BUILD=ffmpeg-n8.1.3-1018-g945159fc5b
# The macOS build's run of ffmpeg.yml (its artifact is kept 90 days, to 2027-03-23: run the
# workflow again and pin the new run before then), and the sums its Build step printed.
FFMPEG_MAC_RUN=51503823344
FFMPEG_MAC_SUMS="1d43de38ef0feeea9c805f53d68b5417baea0c66f5f5be3f6a41c69c43eb4643 ffmpeg
8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643 LICENSE
94c0bfac771f1ebfd127af30631049721487de7c81d60a87be7a9a356fab513c NOTICES
33cb724eb7ce33543c1334a4037b83d8a3847fc9a02b0cd044dc8dc29935483b VERSION"

fetch_ffmpeg() {
  local asset sum platform exe=ffmpeg
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      fetch_ffmpeg_mac
      return ;;
    Linux-x86_64)
      asset=$FFMPEG_BUILD-linux64-gpl-8.1.tar.xz platform=linux-x86_64
      sum=3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da ;;
    Linux-aarch64 | Linux-arm64)
      asset=$FFMPEG_BUILD-linuxarm64-gpl-8.1.tar.xz platform=linux-arm64
      sum=ecc3b94e08441bbb1d1ed4e1d27c6000d8f8e7069a74661db639b8228fce6fdd ;;
    MINGW*-x86_64 | MSYS*-x86_64 | CYGWIN*-x86_64)
      asset=$FFMPEG_BUILD-win64-gpl-8.1.zip platform=windows-x86_64 exe=ffmpeg.exe
      sum=69f58130894c67902d03a475cc3faec8ed621118f803b32a954d430035762264 ;;
    MINGW*-aarch64 | MSYS*-aarch64 | MINGW*-arm64)
      asset=$FFMPEG_BUILD-winarm64-gpl-8.1.zip platform=windows-arm64 exe=ffmpeg.exe
      sum=2c33782b84f6f6693a6a850a0905cfe570cc49016514c72c4c20b71ae52bfdd8 ;;
    *)
      echo "fetch-runtime: no FFmpeg build for $(uname -s) $(uname -m) here: put ffmpeg on the PATH" >&2
      return 1 ;;
  esac
  local dest=runtime/ffmpeg/$platform tmp
  tmp=$(mktemp -d)
  echo "fetch-runtime: $asset"
  curl -fsSL -o "$tmp/$asset" "https://github.com/BtbN/FFmpeg-Builds/releases/download/$FFMPEG_TAG/$asset"
  local got
  got=$(sha256 "$tmp/$asset")
  if [ "$got" != "$sum" ]; then
    echo "fetch-runtime: $asset is $got, not the pinned $sum" >&2
    rm -rf "$tmp"
    return 1
  fi
  local root
  case "$asset" in
    *.zip) unzip -q "$tmp/$asset" -d "$tmp"; root=$tmp/${asset%.zip} ;;
    *) tar xJf "$tmp/$asset" -C "$tmp"; root=$tmp/${asset%.tar.xz} ;;
  esac
  rm -rf "$dest"
  mkdir -p "$dest"
  cp "$root/bin/$exe" "$dest/"
  cp "$root/LICENSE.txt" "$dest/LICENSE"
  echo "$FFMPEG_BUILD ($FFMPEG_TAG)" > "$dest/VERSION"
  rm -rf "$tmp"
  echo "fetch-runtime: $dest ($FFMPEG_BUILD)"
}

fetch_ffmpeg_mac() {
  if [ -z "$FFMPEG_MAC_RUN" ]; then
    echo "fetch-runtime: no FFmpeg build for macOS pinned yet: run native/build-ffmpeg.sh, or brew install ffmpeg" >&2
    return 1
  fi
  local dest=runtime/ffmpeg/macos-arm64 tmp
  tmp=$(mktemp -d)
  echo "fetch-runtime: ffmpeg-macos-arm64 from run $FFMPEG_MAC_RUN"
  gh run download "$FFMPEG_MAC_RUN" -R lumencanvas/latch -n ffmpeg-macos-arm64 -D "$tmp"
  echo "$FFMPEG_MAC_SUMS" | while read -r sum file; do
    if [ "$(sha256 "$tmp/$file")" != "$sum" ]; then
      echo "fetch-runtime: $file isn't the pinned $sum" >&2
      exit 1
    fi
  done
  chmod 755 "$tmp/ffmpeg"
  rm -rf "$dest"
  mkdir -p "$(dirname "$dest")"
  mv "$tmp" "$dest"
  chmod 755 "$dest"
  echo "fetch-runtime: $dest ($(head -1 "$dest/VERSION"))"
}

# The cores' run of cores.yml (its artifacts are kept 90 days), and each platform's sums.
RETRO_RUN=
RETRO_SUMS_macos_arm64=
RETRO_SUMS_linux_x86_64=
RETRO_SUMS_linux_arm64=

fetch_retro() {
  local platform
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) platform=macos-arm64 ;;
    Linux-x86_64) platform=linux-x86_64 ;;
    Linux-aarch64 | Linux-arm64) platform=linux-arm64 ;;
    *)
      echo "fetch-runtime: no libretro cores built for $(uname -s) $(uname -m) yet: native/build-cores.sh builds them" >&2
      return 1 ;;
  esac
  local var="RETRO_SUMS_${platform//-/_}"
  local sums="${!var}"
  if [ -z "$RETRO_RUN" ] || [ -z "$sums" ]; then
    echo "fetch-runtime: no libretro cores pinned for $platform yet: native/build-cores.sh builds them" >&2
    return 1
  fi
  local dest=runtime/retro/$platform tmp
  tmp=$(mktemp -d)
  echo "fetch-runtime: retro-$platform from run $RETRO_RUN"
  gh run download "$RETRO_RUN" -R lumencanvas/latch -n "retro-$platform" -D "$tmp"
  echo "$sums" | while read -r sum file; do
    if [ "$(sha256 "$tmp/$file")" != "$sum" ]; then
      echo "fetch-runtime: $file isn't the pinned $sum" >&2
      exit 1
    fi
  done
  rm -rf "$dest"
  mkdir -p "$(dirname "$dest")"
  mv "$tmp" "$dest"
  chmod 755 "$dest"
  echo "fetch-runtime: $dest ($(wc -l < "$dest/VERSION" | tr -d ' ') cores)"
}

case "$WHAT" in
  mediapipe) fetch_mediapipe ;;
  onnxruntime) fetch_onnxruntime ;;
  ffmpeg) fetch_ffmpeg ;;
  retro) fetch_retro ;;
  all) fetch_mediapipe; fetch_onnxruntime; fetch_ffmpeg; fetch_retro ;;
  *) echo "fetch-runtime: mediapipe, onnxruntime, ffmpeg, retro or all, not $WHAT" >&2; exit 1 ;;
esac
