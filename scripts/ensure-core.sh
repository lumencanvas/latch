#!/usr/bin/env bash
# The Rust core for the page, on a machine that may have no Rust (Netlify's builder): installs
# what's missing at the versions CI uses, then builds it. A site without the core would quietly
# run on the TypeScript engine, so any failure here fails the build.
set -euo pipefail
cd "$(dirname "$0")/.."

export PATH="$HOME/.cargo/bin:$PATH"
WASM_PACK=0.13.1

if ! command -v rustup >/dev/null; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none
fi
# latch-voice reads bellows-voice's dictionary.
git submodule update --init --depth 1 native/third_party/bellows-voice
# In native/, so rustup takes the toolchain native/rust-toolchain.toml pins.
(cd native && { rustup show active-toolchain >/dev/null 2>&1 || rustup toolchain install; })
(cd native && rustup target add wasm32-unknown-unknown)

if ! command -v wasm-pack >/dev/null; then
  [ "$(uname -sm)" = "Linux x86_64" ] || { echo "Install wasm-pack $WASM_PACK first: cargo install wasm-pack"; exit 1; }
  tmp="$(mktemp -d)"
  name="wasm-pack-v$WASM_PACK-x86_64-unknown-linux-musl"
  curl -sSfL "https://github.com/wasm-bindgen/wasm-pack/releases/download/v$WASM_PACK/$name.tar.gz" | tar xz -C "$tmp"
  export PATH="$tmp/$name:$PATH"
fi

npm run build:core
