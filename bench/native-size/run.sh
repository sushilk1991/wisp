#!/usr/bin/env bash
# Run Android, then iOS, and print the comparison. Run this inside the build queue.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"
output="$repo/out/native-size"
mkdir -p "$output"
work=$(mktemp -d "$output/run.XXXXXXXX")
echo "Native size artifacts: $work"
python3 bench/native-size/source-id.py | tee "$work/source.txt"
. platforms/android/scripts/env.sh
export GRADLE_USER_HOME="${NATIVE_SIZE_GRADLE_HOME:-$work/gradle-home}"
analyzer="$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/apkanalyzer"
test -x "$analyzer"
android_rust="${NATIVE_SIZE_ANDROID_RUST_TOOLCHAIN:-1.99.0}"
ios_rust="${NATIVE_SIZE_IOS_RUST_TOOLCHAIN:-1.93.0}"
RUSTUP_TOOLCHAIN="$android_rust" rustc --version
RUSTUP_TOOLCHAIN="$ios_rust" rustc --version
RUSTUP_TOOLCHAIN="$android_rust" bash bench/native-size/build-android.sh "$work/baseline" baseline >"$work/android.log" 2>&1
mode=unsigned
if [[ -n ${IOS_SIZE_TEAM:-} && -n ${IOS_SIZE_PROFILE:-} ]]; then
  # Use only an existing, noninteractive signing setup. On any signing or export failure,
  # build all three unsigned, so the figures always use the same method.
  if RUSTUP_TOOLCHAIN="$ios_rust" bash bench/native-size/build-ios.sh "$work/baseline" baseline thinning >"$work/ios-thinning.log" 2>&1; then
    mode=thinning
  fi
fi
if [[ $mode == unsigned ]]; then
  RUSTUP_TOOLCHAIN="$ios_rust" bash bench/native-size/build-ios.sh "$work/baseline" baseline unsigned >"$work/ios-unsigned.log" 2>&1
fi
python3 bench/native-size/source-id.py | cmp - "$work/source.txt"
cat "$work/source.txt"
python3 bench/native-size/measure.py "$work/baseline" --ios-mode "$mode" --apkanalyzer "$analyzer" | tee "$work/table.md"
