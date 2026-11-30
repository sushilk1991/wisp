#!/usr/bin/env bash
# Build the stub C ABI (stub/wisp_stub.c) for both Android ABIs and drop it in
# jniLibs/, where Gradle packages it as libwisp_ffi.so.
#
#   bash scripts/build-stub.sh
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=env.sh
. "$here/scripts/env.sh"

NDK="${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME (see scripts/env.sh)}"
API="${API:-24}"
TOOLCHAIN="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"

[ -x "$TOOLCHAIN/aarch64-linux-android${API}-clang" ] || {
  echo "!! no NDK clang at $TOOLCHAIN — run scripts/setup-box.sh first" >&2
  exit 1
}

for abi in arm64-v8a x86_64; do
  case "$abi" in
    arm64-v8a) cc="$TOOLCHAIN/aarch64-linux-android${API}-clang" ;;
    x86_64)    cc="$TOOLCHAIN/x86_64-linux-android${API}-clang" ;;
  esac
  out="$here/wisp-android/src/main/jniLibs/$abi"
  mkdir -p "$out"
  echo "-- $abi: $(basename "$cc")"
  "$cc" -shared -fPIC -O2 -Wall -Wextra \
    -I "$here/.." \
    -o "$out/libwisp_ffi.so" \
    "$here/stub/wisp_stub.c" -lm
  file "$out/libwisp_ffi.so" | sed 's/^/   /'
done
echo "== stub .so written for both ABIs"
