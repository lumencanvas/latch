#!/usr/bin/env bash
# FFmpeg for the native host on a Mac, for the chip it runs on (macOS 12 and later): one static
# `ffmpeg`, linked against nothing but the system, with the encoders LATCH's nodes and recorder
# ask for: libx264, libvpx (VP8 and VP9) and libopus; AAC is FFmpeg's own. It's GPL (x264).
#
# Linux and Windows take BtbN's builds (fetch-runtime.sh), which FFmpeg's download page lists.
# It lists none for a Mac that's built like this, so .github/workflows/ffmpeg.yml builds this from source, each
# source pinned to its commit, and fetch-runtime.sh takes the run's artifact. It runs on a Mac
# just as well:
#
#   native/build-ffmpeg.sh <work dir> <out dir>
#
# Autodetection is off, so nothing the machine happens to have (Homebrew's libraries) is linked
# in; the system's own pieces are asked for by name: VideoToolbox and AudioToolbox, zlib, bzip2,
# iconv, and SecureTransport for https.
set -euo pipefail

WORK=$1
OUT=$2
MIN=${MACOS_MIN:-12.0}

FFMPEG_URL=https://github.com/FFmpeg/FFmpeg.git
FFMPEG_REF=refs/tags/n8.1.3
FFMPEG_COMMIT=1041abdc962f4cc4f394aa8de9dc5236c0c3b9e7
X264_URL=https://code.videolan.org/videolan/x264.git
X264_REF=refs/heads/stable
X264_COMMIT=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
VPX_URL=https://github.com/webmproject/libvpx.git
VPX_REF=refs/tags/v1.17.0
VPX_COMMIT=6df3ec34557879fff673706f4a1d9fbd0f3a6f0e
OPUS_URL=https://github.com/xiph/opus.git
OPUS_REF=refs/tags/v1.5.2
OPUS_COMMIT=ddbe48383984d56acd9e1ab6a090c54ca6b735a6

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) ARCH=arm64 VPX_TARGET=arm64-darwin21-gcc ;;
  Darwin-x86_64)
    ARCH=x86_64 VPX_TARGET=x86_64-darwin21-gcc
    # The Intel builds' fast paths are in its assembly; without it they'd encode many times slower.
    command -v nasm >/dev/null || { echo "build-ffmpeg: an Intel build needs nasm (brew install nasm)" >&2; exit 1; } ;;
  *) echo "build-ffmpeg: this builds on a Mac" >&2; exit 1 ;;
esac

export MACOSX_DEPLOYMENT_TARGET=$MIN
mkdir -p "$WORK" "$OUT"
WORK=$(cd "$WORK" && pwd)
OUT=$(cd "$OUT" && pwd)
PREFIX=$WORK/prefix
JOBS=$(sysctl -n hw.ncpu)
FLAGS="-mmacosx-version-min=$MIN"

# A source at its ref, checked to be the pinned commit.
fetch() {
  local dir=$WORK/$1 url=$2 ref=$3 commit=$4
  rm -rf "$dir"
  git init -q "$dir"
  git -C "$dir" fetch -q --depth 1 "$url" "$ref"
  git -C "$dir" checkout -q FETCH_HEAD
  local got
  got=$(git -C "$dir" rev-parse HEAD)
  if [ "$got" != "$commit" ]; then
    echo "build-ffmpeg: $url $ref is $got, not the pinned $commit" >&2
    exit 1
  fi
}

echo "build-ffmpeg: sources"
fetch x264 "$X264_URL" "$X264_REF" "$X264_COMMIT"
fetch libvpx "$VPX_URL" "$VPX_REF" "$VPX_COMMIT"
fetch opus "$OPUS_URL" "$OPUS_REF" "$OPUS_COMMIT"
fetch ffmpeg "$FFMPEG_URL" "$FFMPEG_REF" "$FFMPEG_COMMIT"

echo "build-ffmpeg: x264"
(cd "$WORK/x264" && ./configure --prefix="$PREFIX" --enable-static --disable-cli --enable-pic \
  --extra-cflags="$FLAGS" --extra-ldflags="$FLAGS" >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null)

echo "build-ffmpeg: libvpx"
(cd "$WORK/libvpx" && ./configure --prefix="$PREFIX" --target=$VPX_TARGET --enable-static --disable-shared \
  --enable-pic --enable-vp8 --enable-vp9 --disable-examples --disable-tools --disable-docs --disable-unit-tests \
  >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null)

echo "build-ffmpeg: opus"
cmake -S "$WORK/opus" -B "$WORK/opus/build" -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" \
  -DCMAKE_INSTALL_LIBDIR=lib -DCMAKE_OSX_DEPLOYMENT_TARGET="$MIN" -DBUILD_SHARED_LIBS=OFF \
  -DOPUS_BUILD_PROGRAMS=OFF -DOPUS_BUILD_TESTING=OFF >/dev/null
cmake --build "$WORK/opus/build" -j "$JOBS" >/dev/null
cmake --install "$WORK/opus/build" >/dev/null

echo "build-ffmpeg: ffmpeg"
CONFIGURE=(--prefix="$PREFIX/ffmpeg" --enable-gpl --disable-autodetect
  --enable-videotoolbox --enable-audiotoolbox --enable-zlib --enable-bzlib --enable-iconv --enable-securetransport
  --enable-libx264 --enable-libvpx --enable-libopus
  --disable-ffplay --disable-ffprobe --disable-doc --disable-debug
  --pkg-config-flags=--static --extra-cflags="$FLAGS -I$PREFIX/include" --extra-ldflags="$FLAGS -L$PREFIX/lib"
  --extra-libs=-liconv)
(cd "$WORK/ffmpeg" && PKG_CONFIG_PATH=$PREFIX/lib/pkgconfig ./configure "${CONFIGURE[@]}" >/dev/null \
  && make -j"$JOBS" >/dev/null)

BIN=$WORK/ffmpeg/ffmpeg

# Linked against the system alone, for the macOS asked for, with the encoders it's for.
if otool -L "$BIN" | tail -n +2 | grep -vqE '^\s+(/usr/lib/|/System/Library/)'; then
  echo "build-ffmpeg: it links something not the system's:" >&2
  otool -L "$BIN" >&2
  exit 1
fi
if ! otool -l "$BIN" | grep -A4 LC_BUILD_VERSION | grep -q "minos $MIN"; then
  echo "build-ffmpeg: it isn't built for macOS $MIN" >&2
  otool -l "$BIN" | grep -A4 LC_BUILD_VERSION >&2
  exit 1
fi
ENCODERS=$("$BIN" -hide_banner -encoders)
for e in libx264 libvpx libvpx-vp9 libopus aac; do
  if ! echo "$ENCODERS" | grep -qE "^ [A-Z.]{6} $e "; then
    echo "build-ffmpeg: it has no $e encoder" >&2
    exit 1
  fi
done

cp "$BIN" "$OUT/ffmpeg"
cp "$WORK/ffmpeg/COPYING.GPLv2" "$OUT/LICENSE"
{
  echo "FFmpeg's licence is LICENSE (GPL 2 or later, for x264). Its libraries' licences follow."
  for lib in x264:COPYING libvpx:LICENSE opus:COPYING; do
    echo
    echo "== ${lib%%:*} =="
    cat "$WORK/${lib%%:*}/${lib#*:}"
  done
} > "$OUT/NOTICES"
{
  echo "FFmpeg ${FFMPEG_REF#refs/tags/} ($FFMPEG_COMMIT), macOS $MIN $ARCH"
  echo "x264 $X264_COMMIT, libvpx ${VPX_REF#refs/tags/} ($VPX_COMMIT), opus ${OPUS_REF#refs/tags/} ($OPUS_COMMIT)"
  echo "configure ${CONFIGURE[*]}"
} > "$OUT/VERSION"
(cd "$OUT" && shasum -a 256 ffmpeg LICENSE NOTICES VERSION > SHA256SUMS)
echo "build-ffmpeg: $OUT"
cat "$OUT/SHA256SUMS"
