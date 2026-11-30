#!/usr/bin/env bash
# Source me: toolchain locations. Detects macOS (local builds) or the Linux box.
#
#   . scripts/env.sh
#
# On macOS the Android SDK comes from Android Studio / Homebrew; on Linux from
# the box setup (scripts/setup-box.sh), which keeps it on the root disk.
if [ "$(uname -s)" = "Darwin" ]; then
  export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}"
  export ANDROID_HOME="$ANDROID_SDK_ROOT"
  if [ -z "${ANDROID_NDK_HOME:-}" ]; then
    # newest installed NDK
    export ANDROID_NDK_HOME="$(ls -d "$ANDROID_SDK_ROOT"/ndk/* 2>/dev/null | sort -V | tail -1)"
  fi
  if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
    export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
  fi
  export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$HOME/.gradle}"
else
  export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-/opt/android-sdk}"
  export ANDROID_HOME="$ANDROID_SDK_ROOT"
  export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_SDK_ROOT/ndk/26.1.10909125}"
  export GRADLE_USER_HOME="${GRADLE_USER_HOME:-/opt/gradle-home}"
  export GRADLE_BIN="${GRADLE_BIN:-/opt/gradle-8.9/bin}"
  case ":$PATH:" in *":$GRADLE_BIN:"*) ;; *) export PATH="$GRADLE_BIN:$PATH" ;; esac
  if [ -z "${JAVA_HOME:-}" ]; then
    for candidate in /usr/lib/jvm/java-17-openjdk-amd64 /usr/lib/jvm/temurin-17-jdk-amd64; do
      [ -x "$candidate/bin/java" ] && export JAVA_HOME="$candidate" && break
    done
  fi
fi

case ":$PATH:" in *":$ANDROID_SDK_ROOT/platform-tools:"*) ;;
  *) export PATH="$ANDROID_SDK_ROOT/platform-tools:${JAVA_HOME:+$JAVA_HOME/bin}:$PATH" ;; esac

export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$(ls -d "$ANDROID_SDK_ROOT"/ndk/* 2>/dev/null | sort -V | tail -1)}"
