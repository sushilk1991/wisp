#!/usr/bin/env bash
# Assemble the demo APK and copy it to platforms/android/out/.
#
#   bash scripts/build.sh [--abi-only]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=env.sh
. "$here/scripts/env.sh"
cd "$here"

# The stub is the default engine until scripts/use-core.sh swaps in the Rust core.
if [ ! -f wisp-android/src/main/jniLibs/arm64-v8a/libwisp_ffi.so ] || [ "${1:-}" = "--with-stub" ]; then
  bash scripts/build-stub.sh
fi

echo "== gradle :demo:assembleDebug"
./gradlew --console=plain :demo:assembleDebug "$@"

apk="demo/build/outputs/apk/debug/demo-debug.apk"
mkdir -p out
cp "$apk" out/wisp-demo-debug.apk
ls -l out/wisp-demo-debug.apk
