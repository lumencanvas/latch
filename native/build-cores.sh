#!/usr/bin/env bash
# The libretro cores the Emulator node runs natively (latch-host-retro), built from their sources,
# each pinned to a commit: EmulatorJS 4.2.3's default core for each system it offers, but N64's
# (which needs a GPU context the helper doesn't give). For macOS (12 and later) and Linux; CI runs
# it (.github/workflows/cores.yml), native/fetch-runtime.sh takes its artifact.
#
#   native/build-cores.sh <work dir> <out dir> [core ...]    all of them, or the ones named
#
# The out dir gets <core>_libretro.<dylib|so>, each core's licence (<core>.LICENSE), VERSION
# (the commits) and SHA256SUMS. The cores are GPL or similar; LATCH loads them as separate
# programs' libraries, in a helper process, and ships their licences beside them.
set -euo pipefail

WORK=${1:?usage: native/build-cores.sh <work dir> <out dir> [core ...]}
OUT=${2:?usage: native/build-cores.sh <work dir> <out dir> [core ...]}
shift 2

# core | repository | commit | make directory | makefile (or `cmake`: its libretro target) | licence file
CORES="
fceumm|libretro/libretro-fceumm|fb919fb6fa881aaa6279b765d480220579e5c606|.|Makefile.libretro|Copying
snes9x|libretro/snes9x|af870e0e46e02c64818d02db221040cc06d4aafc|libretro|Makefile|LICENSE
gambatte|libretro/gambatte-libretro|c0d68b5558324305da54bd5d1a31af66c4b0bf5a|.|Makefile|COPYING
mgba|libretro/mgba|0756cfb071bf1031b60777cfa02efa360a015c32|.|cmake|LICENSE
genesis_plus_gx|libretro/Genesis-Plus-GX|51348f65738b0c75f4b8b4488fbc67645e3769af|.|Makefile.libretro|LICENSE.txt
smsplus|libretro/smsplus-gx|ebb3fe198834b655162aed6a58cba270ff3de508|.|Makefile.libretro|docs/license
pcsx_rearmed|libretro/pcsx_rearmed|e18c57469424764a191275868fa292da5899cb42|.|Makefile.libretro|COPYING
mednafen_pce|libretro/beetle-pce-libretro|974fe085a9842be2069afc95beaf469a90e9ae44|.|Makefile|COPYING
stella2014|libretro/stella2014-libretro|7d1361e407e63f29e52892655069e5fb4096e691|.|Makefile|stella/license.txt
"

case "$(uname -s)" in
  Darwin) EXT=dylib; export MACOSX_DEPLOYMENT_TARGET=${MACOSX_DEPLOYMENT_TARGET:-12.0}; JOBS=$(sysctl -n hw.ncpu) ;;
  Linux) EXT=so; JOBS=$(nproc) ;;
  *) echo "build-cores: macOS or Linux, not $(uname -s)" >&2; exit 1 ;;
esac
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

mkdir -p "$WORK" "$OUT"
WORK=$(cd "$WORK" && pwd)
OUT=$(cd "$OUT" && pwd)
: > "$OUT/VERSION"

wanted() { [ $# -eq 0 ] && return 0; local c=$1; shift; for w in "${ONLY[@]}"; do [ "$w" = "$c" ] && return 0; done; return 1; }
ONLY=("$@")

# A here-string, not a pipe: a failure inside stops the script.
while IFS='|' read -r core repo commit dir makefile licence; do
  [ -n "$core" ] || continue
  if [ ${#ONLY[@]} -gt 0 ] && ! wanted "$core" "${ONLY[@]}"; then continue; fi
  src="$WORK/$core"
  if [ ! -d "$src/.git" ] || [ "$(git -C "$src" rev-parse HEAD 2>/dev/null)" != "$commit" ]; then
    rm -rf "$src"
    mkdir -p "$src"
    git -C "$src" init -q
    git -C "$src" fetch -q --depth 1 "https://github.com/$repo" "$commit"
    git -C "$src" checkout -q FETCH_HEAD
    git -C "$src" submodule -q update --init --depth 1 --recursive
  fi
  [ "$(git -C "$src" rev-parse HEAD)" = "$commit" ] || { echo "build-cores: $core isn't at $commit" >&2; exit 1; }
  echo "build-cores: $core"
  if [ "$makefile" = cmake ]; then
    # The libretro core alone: no frontends, no optional libraries found on the machine.
    { cmake -S "$src/$dir" -B "$src/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_LIBRETRO=ON \
        -DBUILD_QT=OFF -DBUILD_SDL=OFF -DBUILD_GL=OFF -DBUILD_GLES2=OFF -DBUILD_GLES3=OFF \
        -DUSE_FFMPEG=OFF -DUSE_ZLIB=OFF -DUSE_PNG=OFF -DUSE_LIBZIP=OFF -DUSE_MINIZIP=OFF \
        -DUSE_SQLITE3=OFF -DUSE_ELF=OFF -DUSE_LUA=OFF -DUSE_JSON_C=OFF -DUSE_EDITLINE=OFF \
        -DUSE_DISCORD_RPC=OFF -DUSE_EPOXY=OFF -DBUILD_SHARED=OFF -DBUILD_STATIC=OFF \
        -DSKIP_LIBRARY=ON -DCMAKE_OSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-}" &&
      cmake --build "$src/build" --target "${core}_libretro" -j"$JOBS"; } > "$WORK/$core.log" 2>&1 ||
      { tail -30 "$WORK/$core.log" >&2; exit 1; }
    lib=$(find "$src/build" -name "${core}_libretro.$EXT" | head -1)
  else
    # Beetle PCE's zlib 1.2.11 turns fdopen into NULL on a Mac, which newer SDKs' stdio.h declares.
    cflags=
    [ "$core" = mednafen_pce ] && [ "$EXT" = dylib ] && cflags=-Dfdopen=fdopen
    CFLAGS="$cflags" make -C "$src/$dir" -f "$makefile" -j"$JOBS" > "$WORK/$core.log" 2>&1 || { tail -30 "$WORK/$core.log" >&2; exit 1; }
    lib="$src/$dir/${core}_libretro.$EXT"
  fi
  [ -n "$lib" ] && [ -f "$lib" ] || { echo "build-cores: $core made no ${core}_libretro.$EXT" >&2; exit 1; }
  cp "$lib" "$OUT/"
  cp "$src/$licence" "$OUT/$core.LICENSE"
  echo "$core $repo $commit" >> "$OUT/VERSION"
done <<< "$CORES"

# Only the system's libraries (and on macOS, its minimum version).
for lib in "$OUT"/*_libretro."$EXT"; do
  if [ "$EXT" = dylib ]; then
    # Not counting the library's own install name (a bare name, or mGBA's @rpath/ one).
    if otool -L "$lib" | tail -n +2 | awk '{print $1}' | grep -vxF "$(otool -D "$lib" | tail -n +2)" |
        grep -vE '^(/usr/lib/|/System/Library/)' | grep -q .; then
      echo "build-cores: $lib links outside the system:" >&2; otool -L "$lib" >&2; exit 1
    fi
  else
    ldd "$lib" | grep -q "not found" && { echo "build-cores: $lib has a missing library" >&2; ldd "$lib" >&2; exit 1; }
  fi
done

(cd "$OUT" && for f in *; do [ "$f" = SHA256SUMS ] || echo "$(sha256 "$f")  $f"; done > SHA256SUMS)
cat "$OUT/SHA256SUMS"
