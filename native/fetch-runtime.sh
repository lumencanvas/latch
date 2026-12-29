#!/usr/bin/env bash
# The libraries a native host loads at run time, into native/runtime/ (git-ignored):
#
#   native/fetch-runtime.sh               all of them
#   native/fetch-runtime.sh mediapipe     libmediapipe only
#   native/fetch-runtime.sh onnxruntime   ONNX Runtime only
#   native/fetch-runtime.sh ffmpeg        FFmpeg only
#   native/fetch-runtime.sh retro         the emulator's libretro cores only
#   native/fetch-runtime.sh zonos3        ZONOS3 Mini's server only
#
# What LATCH builds itself is on its `runtimes-2` release, each archive pinned below by its sha256.
# native/publish-runtimes.sh makes the next one, from runs of the workflows that build them.
#
# libmediapipe: MediaPipe's C task API (vision: face, hand, pose, gesture, holistic, object,
# segmenters, image classifier and embedder; audio: classifier and embedder), built from source
# with OpenCV by .github/workflows/libmediapipe.yml, for macOS 12 and later on Apple Silicon and
# for Linux on x86_64 and arm64 (a Raspberry Pi 4 or 5). It goes to
# runtime/libmediapipe/<platform>/, with its headers and licences.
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
# one until about 2028-11), pinned with the sha256 GitHub publishes. For a Mac, with either
# chip, native/build-ffmpeg.sh's build (.github/workflows/ffmpeg.yml). To runtime/ffmpeg/<platform>/ with
# its licence. Without it, latch-host-media uses the PATH's ffmpeg.
#
# The emulator's libretro cores (latch-host-retro): native/build-cores.sh's builds
# (.github/workflows/cores.yml), for macOS arm64, Linux x86_64 and Linux arm64. To
# runtime/retro/<platform>/.
#
# ZONOS3 Mini's server (latch-host-voice: Text to Speech's Zonos3 mini, Clone Voice):
# native/build-zonos.sh's build (.github/workflows/zonos.yml), for macOS arm64, Linux x86_64 and Linux
# arm64. To runtime/zonos3/<platform>/.
#
# It ends with 3 when a library has no build for this system, and 1 or another code when one didn't
# arrive. `all` goes on past a library with no build.
set -euo pipefail
cd "$(dirname "$0")"

WHAT=${1:-all}

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

# unpack_zip <file> <folder>. (Windows' own tar reads a zip, and GitHub's Windows machines have no unzip.)
unpack_zip() {
  if command -v unzip >/dev/null; then
    unzip -q "$1" -d "$2"
  else
    "$(cygpath -u "$SYSTEMROOT")/System32/tar.exe" -xf "$(cygpath -w "$1")" -C "$(cygpath -w "$2")"
  fi
}

RUNTIMES=https://github.com/lumencanvas/latch/releases/download/runtimes-2
SUMS='7ba96e1733f6fbba064966304408f2a67ab6809e3136062693eb7b0aa026c8bf  ffmpeg-macos-arm64
e596a88fd02e0c86f818c18162470a10aa0bf97255819a35064c40c55b286347  ffmpeg-macos-x86_64
70cea8d66006735b03783d377723224faf0b9c39553e0d761bbe368bcd32e4ba  libmediapipe-linux-arm64
228d461bab94eaecf7d9f6cba32ef1559647ea55c04ad52ed7f14c306c4f59c5  libmediapipe-linux-x86_64
3bbf5dfc8e02193f9d174c58e543bad1a829e7af766aeeeed4e660b134144f26  libmediapipe-macos-arm64
049d4179e1dd2204a55de14b9d64bc94be51ba78ac0b6ea2a1ffadbaeae10f7f  retro-linux-arm64
b3648accc0f3084e109304d715da35d976edc60fd02355dd1f6a2bbfa803eca1  retro-linux-x86_64
3ba73f54c9e01877811f1579e4eb7809db4d1ac9da6da69e8b782d841b78474c  retro-macos-arm64
53dc68f0d534d0ed82953e5e7f1631ad280ac826194ba72f10b02051f64763e1  zonos3-linux-arm64
c3787cdc19c3907bcb50f994851a9d78ee7fad9e6a3f2ade02d552abc52a9254  zonos3-linux-x86_64
50b0d41ac34b2560dfee59bcc7ab3803871226c9b32aa1663cc6690f7b7eeec1  zonos3-macos-arm64'

# LATCH's own build of a library for this machine, to runtime/<library>/<platform>/.
fetch_ours() {
  local library=$1 platform name sum tmp got
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) platform=macos-arm64 ;;
    Darwin-x86_64) platform=macos-x86_64 ;;
    Linux-x86_64) platform=linux-x86_64 ;;
    Linux-aarch64 | Linux-arm64) platform=linux-arm64 ;;
    *) platform=$(uname -s)-$(uname -m) ;;
  esac
  name=$library-$platform
  sum=$(awk -v name="$name" '$2 == name { print $1 }' <<< "$SUMS")
  if [ -z "$sum" ]; then
    echo "fetch-runtime: no $library build for $platform" >&2
    return 3
  fi
  tmp=$(mktemp -d)
  echo "fetch-runtime: $name"
  curl -fsSL -o "$tmp/$name.tar.gz" "$RUNTIMES/$name.tar.gz"
  got=$(sha256 "$tmp/$name.tar.gz")
  if [ "$got" != "$sum" ]; then
    echo "fetch-runtime: $name is $got, not the pinned $sum" >&2
    rm -rf "$tmp"
    return 1
  fi
  local dest=runtime/$library/$platform
  rm -rf "$dest"
  mkdir -p "$dest"
  tar xzf "$tmp/$name.tar.gz" -C "$dest"
  rm -rf "$tmp"
  echo "fetch-runtime: $dest ($(head -1 "$dest/VERSION"))"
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
    MINGW*-x86_64 | MSYS*-x86_64 | CYGWIN*-x86_64)
      asset=onnxruntime-win-x64-$ORT.zip platform=windows-x86_64 lib=onnxruntime.dll
      sum=6ebe99b5564bf4d029b6e93eac9ff423682b6212eade769e9ca3f685eaf500b4 ;;
    *)
      echo "fetch-runtime: no ONNX Runtime build for $(uname -s) $(uname -m) here" >&2
      return 3 ;;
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
  local root
  case "$asset" in
    *.zip) unpack_zip "$tmp/$asset" "$tmp"; root=$tmp/${asset%.zip} ;;
    *) tar xzf "$tmp/$asset" -C "$tmp"; root=$tmp/${asset%.tgz} ;;
  esac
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

fetch_ffmpeg() {
  local asset sum platform exe=ffmpeg
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64 | Darwin-x86_64)
      fetch_ours ffmpeg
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
      return 3 ;;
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
    *.zip) unpack_zip "$tmp/$asset" "$tmp"; root=$tmp/${asset%.zip} ;;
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

case "$WHAT" in
  mediapipe) fetch_ours libmediapipe ;;
  onnxruntime) fetch_onnxruntime ;;
  ffmpeg) fetch_ffmpeg ;;
  retro) fetch_ours retro ;;
  zonos3) fetch_ours zonos3 ;;
  all)
    for library in mediapipe onnxruntime ffmpeg retro zonos3; do
      code=0
      ./fetch-runtime.sh "$library" || code=$?
      if [ "$code" != 0 ] && [ "$code" != 3 ]; then exit "$code"; fi
    done ;;
  *) echo "fetch-runtime: mediapipe, onnxruntime, ffmpeg, retro, zonos3 or all, not $WHAT" >&2; exit 1 ;;
esac
