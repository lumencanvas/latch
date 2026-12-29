#!/usr/bin/env bash
# The libraries LATCH builds itself, from their workflow runs' artifacts (which GitHub deletes
# after 90 days) to a GitHub release, where native/fetch-runtime.sh takes them from:
#
#   native/publish-runtimes.sh <tag> <out dir> <run id>...
#   native/publish-runtimes.sh runtimes-2 /tmp/runtimes 50709251050 51517712915 52395420412 52435311823
#
# It packs each artifact, once its files match its own SHA256SUMS, writes the release's notes from
# what each was built from, and prints the lines to pin in fetch-runtime.sh. Look at the out dir,
# then run it again with PUBLISH=1, which makes the release from what's there. That's public.
#
# The release is a prerelease, and its tag isn't a version, so neither the app's updates nor
# GitHub's "latest" take it for one of LATCH's. Never change a published one: older checkouts pin
# its files. Make the next (runtimes-3) with every library in it.
set -euo pipefail

usage="usage: native/publish-runtimes.sh <tag> <out dir> <run id>..."
TAG=${1:?$usage}
OUT=${2:?$usage}
shift 2
REPO=lumencanvas/latch
case "$TAG" in runtimes-*) ;; *) echo "publish-runtimes: a tag like runtimes-2, not $TAG" >&2; exit 1 ;; esac

# (an archive names no user or group of the machine it was packed on)
if tar --version | grep -q bsdtar; then OWNER=(--uid 0 --gid 0 --numeric-owner); else OWNER=(--owner=0 --group=0 --numeric-owner); fi
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

if [ "${PUBLISH:-}" = 1 ]; then
  cd "$OUT"
  sha256 -c SHA256SUMS
  # The commit the build scripts are at, which the release's source archive then has.
  gh release create "$TAG" -R "$REPO" --prerelease --latest=false --target "$(cat COMMIT)" \
    --title "Native libraries ($TAG)" --notes-file NOTES.md ./*.tar.gz SHA256SUMS
  exit
fi

[ $# -gt 0 ] || { echo "$usage" >&2; exit 1; }
rm -rf "$OUT/files"
mkdir -p "$OUT/files"
git -C "$(dirname "$0")" rev-parse '@{upstream}' > "$OUT/COMMIT"
for run in "$@"; do gh run download "$run" -R "$REPO" -D "$OUT/files"; done
cd "$OUT"
{
  echo "The libraries LATCH's native player loads, built from source by this repository's workflows and fetched by"
  echo "\`native/fetch-runtime.sh\`. This isn't a version of LATCH: [those are here](https://github.com/$REPO/releases/latest)."
  echo
  echo "Each archive has its licences, and \`VERSION\` with the commits it was built from. FFmpeg and most of the"
  echo "emulator's cores are GPL, and some cores allow non-commercial use only. The scripts that build them, at this"
  echo "tag, are \`native/build-ffmpeg.sh\`, \`native/build-cores.sh\`, \`native/build-zonos.sh\` and"
  echo "\`.github/workflows/libmediapipe.yml\`."
  for dir in files/*/; do
    name=$(basename "$dir")
    (cd "$dir" && sha256 -c SHA256SUMS >/dev/null) || { echo "publish-runtimes: $name isn't what its SHA256SUMS says" >&2; exit 1; }
    COPYFILE_DISABLE=1 tar --format ustar "${OWNER[@]}" -czf "$name.tar.gz" -C "$dir" .
    printf '\n### %s\n\n```\n' "$name"
    grep -v '^configure ' "$dir/VERSION"
    echo '```'
  done
} > NOTES.md
sha256 ./*.tar.gz | sed 's| \./| |' > SHA256SUMS
cat SHA256SUMS
