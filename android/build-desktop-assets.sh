#!/bin/sh
# Stage signed Android and universal macOS assets for the desktop plugin package.
set -eu
android_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
output=${1:?Specify the lib/mobile output directory}
mode=${2:-release}
case "$mode" in
  release) : "${MOTU_ANDROID_KEYSTORE:?Set a release keystore or choose local-test}" ;;
  local-test)
    : "${MOTU_ANDROID_TEST_KEYSTORE:?Set a persistent local test keystore outside the package}"
    unset MOTU_ANDROID_KEYSTORE
    ;;
  *) exit 2 ;;
esac
mkdir -p "$output"
stage=$(mktemp -d "${TMPDIR:-/tmp}/motu-mobile-assets.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
for arch in arm64 x86_64; do
  xcrun swiftc -O -target "$arch-apple-macos11.0" -module-cache-path "$stage/modules" \
    "$android_dir/channels-player.swift" -o "$stage/channels-player-$arch"
done
xcrun lipo -create "$stage/channels-player-arm64" "$stage/channels-player-x86_64" -output "$stage/channels-player"
codesign --force --sign - "$stage/channels-player"
sh "$android_dir/build.sh" "$stage"
install -m 755 "$stage/channels-player" "$output/channels-player"
install -m 644 "$stage/motu-knowledge-capture.apk" "$output/motu-knowledge-capture.apk"
