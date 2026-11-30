#!/usr/bin/env bash
# Install the Android toolchain on a Linux build machine, once, idempotently.
#
#   The SDK, Gradle and its dependency cache go under /opt by default
#   (override with ANDROID_SDK_ROOT / GRADLE_INSTALL). Re-running this script
#   changes nothing if the pieces are already there.
#
# Run from platforms/android:  bash scripts/setup-box.sh
set -euo pipefail

SDK="${ANDROID_SDK_ROOT:-/opt/android-sdk}"
GRADLE_HOME_DIST="${GRADLE_INSTALL:-/opt}"
GRADLE_VERSION="${GRADLE_VERSION:-8.9}"
CMDLINE_ZIP="commandlinetools-linux-11076708_latest.zip"
CMDLINE_URL="https://dl.google.com/android/repository/$CMDLINE_ZIP"
NDK_VERSION="${NDK_VERSION:-26.1.10909125}"

echo "== setup-box: SDK=$SDK gradle=$GRADLE_VERSION ndk=$NDK_VERSION"

sudo -n mkdir -p "$SDK" /opt/gradle-home
sudo -n chown -R "$(id -u):$(id -g)" "$SDK" /opt/gradle-home

export GRADLE_USER_HOME=/opt/gradle-home

# 1. JDK (the CI template ships Temurin 17; fail loudly if it is missing).
if ! command -v java >/dev/null 2>&1; then
  echo "!! no java on PATH: install a JDK 17 first" >&2
  exit 1
fi
java -version 2>&1 | head -2

# 2. Android command-line tools
if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "-- installing command-line tools"
  tmp=$(mktemp -d)
  curl -fsSL "$CMDLINE_URL" -o "$tmp/cmdline.zip"
  mkdir -p "$SDK/cmdline-tools"
  ( cd "$tmp" && unzip -q cmdline.zip )
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$tmp/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -rf "$tmp"
fi

export ANDROID_SDK_ROOT="$SDK"
export ANDROID_HOME="$SDK"
SM="$SDK/cmdline-tools/latest/bin/sdkmanager"

# 3. Platform, build-tools, NDK (accepting licences is required and is local to this box)
yes | "$SM" --sdk_root="$SDK" --licenses >/dev/null 2>&1 || true
"$SM" --sdk_root="$SDK" --install \
  "platform-tools" "platforms;android-34" "build-tools;34.0.0" "ndk;$NDK_VERSION" 2>&1 | tail -3

# 4. Gradle distribution (the wrapper is generated once, then reused)
if [ ! -x "$GRADLE_HOME_DIST/gradle-$GRADLE_VERSION/bin/gradle" ]; then
  echo "-- installing Gradle $GRADLE_VERSION"
  tmp=$(mktemp -d)
  curl -fsSL "https://services.gradle.org/distributions/gradle-$GRADLE_VERSION-bin.zip" -o "$tmp/gradle.zip"
  ( cd "$tmp" && unzip -q gradle.zip )
  sudo -n rm -rf "$GRADLE_HOME_DIST/gradle-$GRADLE_VERSION"
  sudo -n mv "$tmp/gradle-$GRADLE_VERSION" "$GRADLE_HOME_DIST/"
  rm -rf "$tmp"
fi

# 5. Gradle wrapper for this project (generated once; gradlew is then the entry point)
if [ ! -f gradlew ]; then
  echo "-- generating the Gradle wrapper"
  "$GRADLE_HOME_DIST/gradle-$GRADLE_VERSION/bin/gradle" wrapper --gradle-version "$GRADLE_VERSION" -q
fi

echo "== versions"
echo "sdkmanager: $("$SM" --version 2>/dev/null | tail -1)"
echo "gradle:     $("$GRADLE_HOME_DIST/gradle-$GRADLE_VERSION/bin/gradle" --version | sed -n 's/^Gradle //p')"
echo "ndk:        $(ls "$SDK/ndk" 2>/dev/null | tr '\n' ' ')"
echo "platforms:  $(ls "$SDK/platforms" 2>/dev/null | tr '\n' ' ')"
echo "build-tools:$(ls "$SDK/build-tools" 2>/dev/null | tr '\n' ' ')"
echo "== setup-box done"
