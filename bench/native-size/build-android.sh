#!/usr/bin/env bash
# Run inside the build queue. The workspace is disposable and outside the sources.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=$1
profile=$2
scope=${3:-all}
mkdir -p "$work"
work=$(cd "$work" && pwd)
. "$repo/platforms/android/scripts/env.sh"
export ANDROID_NDK_HOME="$ANDROID_SDK_ROOT/ndk/28.2.13676358"
export CARGO_TARGET_DIR="$work/cargo"
unset WISP_RENDERER
test -x "$JAVA_HOME/bin/keytool"
test -d "$ANDROID_NDK_HOME"
test -d "$ANDROID_SDK_ROOT/platforms/android-36"

project="$work/android"
mkdir -p "$project/scripts"
cp -R "$repo/bench/native-size/android/." "$project/"
cp "$repo"/platforms/android/scripts/{env,use-core}.sh "$project/scripts/"
# Download with curl so the wrapper's JVM does not have to follow GitHub's release redirect.
gradle_home="$(dirname "$work")/tools/gradle-8.13"
if [[ ! -x "$gradle_home/bin/gradle" ]]; then
  tools="$(dirname "$gradle_home")"
  mkdir -p "$tools"
  curl --fail --silent --show-error --location --retry 2 \
    https://downloads.gradle.org/distributions/gradle-8.13-bin.zip -o "$tools/gradle-8.13-bin.zip"
  (cd "$tools" && printf '%s  %s\n' \
    20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78 gradle-8.13-bin.zip | shasum -a 256 -c)
  unzip -oq "$tools/gradle-8.13-bin.zip" -d "$tools"
fi
gradle=("$gradle_home/bin/gradle" --no-daemon --max-workers=4)
module="$project/wisp-android"
mkdir -p "$module/src/main"
cp "$repo"/platforms/android/wisp-android/{build.gradle.kts,consumer-rules.pro} "$module/"
cp "$repo/platforms/android/wisp-android/src/main/AndroidManifest.xml" "$module/src/main/"
cp -R "$repo/platforms/android/wisp-android/src/main/java" "$module/src/main/"
cd "$project"
if [[ ! -f size-debug.keystore ]]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore size-debug.keystore -storepass android \
    -alias androiddebugkey -keypass android -dname 'CN=Native Size Benchmark' \
    -keyalg RSA -keysize 2048 -validity 3650
fi
if [[ $profile == baseline ]]; then
  if [[ $scope == all ]]; then
    # Let Gradle fetch dependencies and build the comparison APKs before compiling Wisp.
    "${gradle[@]}" :app:assembleEmptyRelease :app:assembleRiveRelease
  fi
  WISP_FFI_CRATE="$repo/crates/wisp-ffi" bash scripts/use-core.sh
else
  # Candidates need only the device ABI selected by the benchmark APK.
  cargo ndk --platform 24 -t arm64-v8a -o "$module/src/main/jniLibs" \
    build --manifest-path "$repo/Cargo.toml" --locked -j 4 -p wisp-ffi --release
fi
"${gradle[@]}" :app:assembleWispRelease
