#!/usr/bin/env bash
# The libraries a native host loads at run time, into native/runtime/ (git-ignored):
#
#   native/fetch-runtime.sh               both
#   native/fetch-runtime.sh mediapipe     libmediapipe only
#   native/fetch-runtime.sh onnxruntime   ONNX Runtime only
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

case "$WHAT" in
  mediapipe) fetch_mediapipe ;;
  onnxruntime) fetch_onnxruntime ;;
  all) fetch_mediapipe; fetch_onnxruntime ;;
  *) echo "fetch-runtime: mediapipe, onnxruntime or all, not $WHAT" >&2; exit 1 ;;
esac
