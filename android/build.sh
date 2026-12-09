#!/bin/sh
# Build a local test APK with an isolated debug signing key.
set -eu
app_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
: "${JAVA_HOME:?Set JAVA_HOME to a JDK}"
: "${ANDROID_JAR:?Set ANDROID_JAR to the API 35 android.jar}"
: "${ANDROID_BUILD_TOOLS:?Set ANDROID_BUILD_TOOLS to the Android build tools directory}"
apk=motu-knowledge-capture.apk
output=${1:?Specify a writable build directory}
mkdir -p "$output"
output=$(CDPATH= cd -- "$output" && pwd)
build=$(mktemp -d "$output/build.XXXXXXXX")
trap 'rm -rf "$build"' EXIT
mkdir "$build/classes" "$build/dex"
"$JAVA_HOME/bin/javac" --release 11 -classpath "$ANDROID_JAR" -d "$build/classes" $(find "$app_dir/src" -name "*.java")
"$JAVA_HOME/bin/jar" --create --file "$build/classes.jar" -C "$build/classes" .
JAVA_HOME="$JAVA_HOME" "$ANDROID_BUILD_TOOLS/d8" --min-api 29 --lib "$ANDROID_JAR" --output "$build/dex" "$build/classes.jar"
"$ANDROID_BUILD_TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest "$app_dir/AndroidManifest.xml" -o "$build/unsigned.apk"
(cd "$build/dex" && zip -q "$build/unsigned.apk" classes.dex)
"$ANDROID_BUILD_TOOLS/zipalign" -f 4 "$build/unsigned.apk" "$build/aligned.apk"
if [ -n "${MOTU_ANDROID_KEYSTORE:-}" ]; then
  : "${MOTU_ANDROID_KEY_ALIAS:?Set the signing key alias}"
  : "${MOTU_ANDROID_KEYSTORE_PASS:?Set the Android keystore password}"
  : "${MOTU_ANDROID_KEY_PASS:?Set the Android signing key password}"
  set -- --ks "$MOTU_ANDROID_KEYSTORE" --ks-key-alias "$MOTU_ANDROID_KEY_ALIAS" \
    --ks-pass env:MOTU_ANDROID_KEYSTORE_PASS --key-pass env:MOTU_ANDROID_KEY_PASS
else
  test_key=${MOTU_ANDROID_TEST_KEYSTORE:-$output/local-test.jks}
  if [ ! -f "$test_key" ]; then
    "$JAVA_HOME/bin/keytool" -genkeypair -alias local-test -keystore "$test_key" -storepass android -keypass android \
      -dname 'CN=Motu Knowledge Local Test' -keyalg RSA -keysize 2048 -validity 365
  fi
  set -- --ks "$test_key" --ks-key-alias local-test --ks-pass pass:android --key-pass pass:android
fi
JAVA_HOME="$JAVA_HOME" "$ANDROID_BUILD_TOOLS/apksigner" sign "$@" --out "$output/$apk" "$build/aligned.apk"
JAVA_HOME="$JAVA_HOME" "$ANDROID_BUILD_TOOLS/apksigner" verify "$output/$apk"
