#!/usr/bin/env bash
# ZONOS3 Mini's own server, which Text to Speech's Zonos3 mini and Clone Voice run natively
# (latch-host-voice's zonos.rs), built from Zyphra's source (MIT) at the commit the browser's engine
# is built from (scripts/build-zonos.mjs), as one program that needs only the system's libraries. For
# macOS (12 and later; it runs on the GPU of an Apple Silicon Mac) and Linux (on the processor). CI
# runs it (.github/workflows/zonos.yml).
#
#   native/build-zonos.sh <work dir> <out dir>      e.g. native/runtime/zonos3/macos-arm64
#
# native/build-zonos.patch is what LATCH changes in it: it ends when the program that started it
# does, it forgets a recording once it has given its voice, and it builds for macOS before 13.3.
#
# It needs git, cmake, a C++17 compiler and cargo (its text normaliser is Rust).
set -euo pipefail

WORK=${1:?usage: native/build-zonos.sh <work dir> <out dir>}
OUT=${2:?usage: native/build-zonos.sh <work dir> <out dir>}
PATCH=$(cd "$(dirname "$0")" && pwd)/build-zonos.patch
REPO=https://github.com/Zyphra/ZONOS3-Mini
COMMIT=9d9dfaae33f8b8303f22966e7b047fb976f261b2

case "$(uname -s)" in
  Darwin) export MACOSX_DEPLOYMENT_TARGET=${MACOSX_DEPLOYMENT_TARGET:-12.0}; JOBS=$(sysctl -n hw.ncpu) ;;
  Linux) JOBS=$(nproc) ;;
  *) echo "build-zonos: macOS or Linux, not $(uname -s)" >&2; exit 1 ;;
esac
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

mkdir -p "$WORK" "$OUT"
WORK=$(cd "$WORK" && pwd)
OUT=$(cd "$OUT" && pwd)

# The server, what it's built with, and nothing of the model's training or the studio.
src=$WORK/zonos3
rm -rf "$src"
git init -q "$src"
git -C "$src" remote add origin "$REPO"
git -C "$src" sparse-checkout set servers/ggml servers/api model/src/zonos3/registries third_party
git -C "$src" fetch -q --depth 1 --filter=blob:none origin "$COMMIT"
git -C "$src" checkout -q FETCH_HEAD
[ "$(git -C "$src" rev-parse HEAD)" = "$COMMIT" ] || { echo "build-zonos: not at $COMMIT" >&2; exit 1; }
git -C "$src" submodule -q update --init --depth 1 servers/ggml/ggml third_party/zyphra-textnorm
git -C "$src" apply "$PATCH"

# One program, for any machine of its kind rather than this one.
server=$src/servers/ggml
{ cmake -S "$server" -B "$server/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF -DBUILD_SHARED_LIBS=OFF \
    -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DCMAKE_OSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-}" &&
  cmake --build "$server/build" --target zonos3-server -j"$JOBS"; } > "$WORK/build.log" 2>&1 ||
  { tail -40 "$WORK/build.log" >&2; exit 1; }

cp "$server/build/zonos3-server" "$OUT/"
if [ "$(uname -s)" = Darwin ]; then
  if otool -L "$OUT/zonos3-server" | tail -n +2 | awk '{print $1}' | grep -vE '^(/usr/lib/|/System/Library/)' | grep -q .; then
    echo "build-zonos: it links outside the system:" >&2; otool -L "$OUT/zonos3-server" >&2; exit 1
  fi
else
  strip "$OUT/zonos3-server"
  if ldd "$OUT/zonos3-server" | grep -q "not found"; then
    echo "build-zonos: it has a missing library:" >&2; ldd "$OUT/zonos3-server" >&2; exit 1
  fi
fi

# Its licence, and those of what's built into it.
{
  echo "ZONOS3 Mini's server ($REPO at $COMMIT), with LATCH's changes, and what's built into it."
  (cd "$src" && find . \( -iname 'LICENSE*' -o -iname 'NOTICE*' -o -iname COPYRIGHT \) -type f \
      -not -path './servers/ggml/build/*' -not -path './.git/*' | sort) | while read -r f; do
    printf '\n\n======== %s ========\n\n' "${f#./}"
    cat "$src/$f"
  done
  # What's in one header has its notice at the top of it.
  for f in httplib.h json.hpp pocketfft_hdronly.hpp; do
    printf '\n\n======== servers/ggml/vendor/%s ========\n\n' "$f"
    sed -n '1,/^#ifndef/p' "$server/vendor/$f" | sed '$d'
  done
} > "$OUT/LICENSE"
echo "ZONOS3-Mini $COMMIT" > "$OUT/VERSION"
(cd "$OUT" && for f in LICENSE VERSION zonos3-server; do echo "$(sha256 "$f")  $f"; done > SHA256SUMS)
cat "$OUT/SHA256SUMS"
