#!/bin/sh
# Replace a verified Actions candidate's Android test APK with a locally signed release APK.
set +x
set -eu
umask 077
export LC_ALL=C

fail() { printf '%s\n' "$*" >&2; exit 1; }
[ "$#" -ge 3 ] && [ "$#" -le 4 ] ||
  fail "Usage: sh scripts/release-macos.sh <tag> <Actions run ID> <output directory> [--prepare-only]"
tag=$1
run_id=$2
output=$3
mode=${4:-}
[ -z "$mode" ] || [ "$mode" = --prepare-only ] || fail "Unknown option: $mode"
case "$run_id" in ''|*[!0-9]*) fail 'Use the numeric GitHub Actions run ID.' ;; esac
[ "$(uname -s)" = Darwin ] || fail 'Run this script on the Mac that holds the Android signing key.'

repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
slug=motu-art/dsh-knowledge-library
url="https://github.com/$slug.git"
version=$(node -p 'require(process.argv[1]).version' "$repo/package.json")
case "$version" in ''|*[!0-9A-Za-z.-]*) fail 'Invalid package version.' ;; esac
[ "$tag" = "v$version" ] || fail "The tag must match package.json (v$version)."
[ -z "$(git -C "$repo" status --porcelain)" ] || fail 'Use a clean checkout of the release tag.'
commit=$(git -C "$repo" rev-parse --verify "refs/tags/$tag^{commit}")
[ "$(git -C "$repo" rev-parse HEAD)" = "$commit" ] || fail 'Check out the release tag before signing.'

verify_remote_tag() {
  refs=$(git ls-remote --exit-code "$url" "refs/tags/$tag" "refs/tags/$tag^{}")
  remote_commit=$(printf '%s\n' "$refs" | awk -v ref="refs/tags/$tag" '
    $2 == ref { tag = $1 } $2 == ref "^{}" { commit = $1 }
    END { print (commit == "" ? tag : commit) }')
  [ "$remote_commit" = "$commit" ] || fail 'The remote tag points to a different commit.'
}

verify_remote_tag
attempt=$(gh api "repos/$slug/actions/runs/$run_id" | node -e '
  const [slug, commit] = process.argv.slice(1)
  const run = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  if (run.conclusion !== "success" || run.event !== "workflow_dispatch" ||
      run.path?.split("@")[0] !== ".github/workflows/build-knowledge-library.yml" ||
      run.head_repository?.full_name !== slug || run.head_sha !== commit ||
      !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    throw new Error("Use a successful Build knowledge library run dispatched from this release tag.")
  }
  console.log(run.run_attempt)
' "$slug" "$commit") || fail 'Could not verify the Actions run.'

stage=$(mktemp -d "${TMPDIR:-/tmp}/motu-knowledge-release.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
gh run download "$run_id" --repo "$slug" --name "knowledge-library-candidate-$attempt" --dir "$stage/download"
[ "$(cat "$stage/download/SOURCE_REF")" = "refs/tags/$tag" ] || fail 'The candidate was not built from the release tag.'
candidate="$stage/download/knowledge-library-candidate.tgz"
actual=$(shasum -a 256 "$candidate" | awk '{print $1}')
[ "$(cat "$stage/download/SHA256SUMS")" = "$actual  knowledge-library-candidate.tgz" ] ||
  fail 'The candidate SHA-256 does not match the uploaded checksum.'
mkdir "$stage/original" "$stage/final" "$stage/delivery"
tar -xzf "$candidate" -C "$stage/original"
source_package="$stage/original/package"
node -e '
  const [manifest, version] = process.argv.slice(1)
  const value = require(manifest)
  if (value.name !== "@deepseek-ai/dsh-knowledge-library" || value.version !== version) {
    throw new Error("The candidate package name or version differs from the release tag.")
  }
' "$source_package/package.json" "$version"
for entry in lib/index.js lib/client.js cordis.patch.yml lib/mobile/channels-player lib/mobile/motu-knowledge-capture.apk; do
  [ -s "$source_package/$entry" ] || fail "Candidate file missing: $entry"
done
xcrun lipo -verify_arch arm64 x86_64 "$source_package/lib/mobile/channels-player"

export JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home -v 21)}"
export ANDROID_JAR="${ANDROID_JAR:-${ANDROID_HOME:-$HOME/Library/Android/sdk}/platforms/android-35/android.jar}"
export ANDROID_BUILD_TOOLS="${ANDROID_BUILD_TOOLS:-${ANDROID_HOME:-$HOME/Library/Android/sdk}/build-tools/35.0.0}"
[ -r "$ANDROID_JAR" ] && [ -x "$ANDROID_BUILD_TOOLS/apksigner" ] ||
  fail 'Install Android platform 35 and build tools 35.0.0, or configure their paths.'
keystore="$HOME/Library/Application Support/MotuArt Signing/knowledge-capture-release.p12"
[ -f "$keystore" ] || fail 'The Motu Android release keystore is missing.'
password=$(/usr/bin/security find-generic-password -a art.motu.knowledgecapture -s 'MotuArt Android release signing' -w "$HOME/Library/Keychains/login.keychain-db")
[ -n "$password" ] || fail 'The Motu signing password is missing from the login keychain.'
MOTU_ANDROID_KEYSTORE="$keystore" MOTU_ANDROID_KEY_ALIAS=motu-knowledge-capture \
  MOTU_ANDROID_KEYSTORE_PASS="$password" MOTU_ANDROID_KEY_PASS="$password" \
  sh "$repo/android/build.sh" "$stage/signed"
unset password

fingerprint=78bf5d7696db20a5015427e7690a26342890cfe617cfd7ea0c3290d32570bad5
apk="$stage/signed/motu-knowledge-capture.apk"
"$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --print-certs "$apk" > "$stage/apk-verification.txt"
grep -Fx 'Number of signers: 1' "$stage/apk-verification.txt" >/dev/null
grep -Fx "Signer #1 certificate SHA-256 digest: $fingerprint" "$stage/apk-verification.txt" >/dev/null ||
  fail 'The APK certificate differs from the Motu release certificate.'
cp -R "$source_package" "$stage/final/package"
cp "$apk" "$stage/final/package/lib/mobile/motu-knowledge-capture.apk"
npm pack "$stage/final/package" --offline --ignore-scripts --pack-destination "$stage/delivery"
file="deepseek-ai-dsh-knowledge-library-$version.tgz"
mkdir "$stage/repacked"
tar -xzf "$stage/delivery/$file" -C "$stage/repacked"
diff -qr "$stage/final/package" "$stage/repacked/package"
mkdir -p "$output"
delivery=$(mktemp -d "$output/$tag.XXXXXXXX")
cp "$stage/delivery/$file" "$stage/apk-verification.txt" "$delivery/"
(cd "$delivery" && shasum -a 256 "$file" > SHA256SUMS)
printf 'Verified release files: %s\n' "$delivery"

if [ "$mode" != --prepare-only ]; then
  verify_remote_tag
  gh release create "$tag" "$delivery/$file" "$delivery/SHA256SUMS" \
    --repo "$slug" --verify-tag --draft --title "DSH Knowledge Library $version" --generate-notes
fi
