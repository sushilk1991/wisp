#!/usr/bin/env bash
# Swap the stub for the real engine: build wisp-ffi for both Android ABIs with
# cargo-ndk and copy the resulting libwisp_ffi.so into jniLibs/.
#
#   bash scripts/use-core.sh [--prebuilt <cargo-ndk-output-directory>]
#
# WISP_RENDERER: unset, empty or "vello" keeps wisp-ffi's default features (vello_cpu);
# "tiny-skia" builds the reference renderer instead.
#
# Requires the Rust toolchain plus `rustup target add` for the two Android
# targets and `cargo install cargo-ndk`; this script installs them once.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../.." && pwd)"
destination="$here/wisp-android/src/main/jniLibs"

if [[ $# == 2 && $1 == --prebuilt ]]; then
  for abi in arm64-v8a x86_64; do
    test -s "$2/$abi/libwisp_ffi.so" || {
      echo "!! missing prebuilt library: $2/$abi/libwisp_ffi.so" >&2
      exit 1
    }
  done
  for abi in arm64-v8a x86_64; do
    mkdir -p "$destination/$abi"
    cp "$2/$abi/libwisp_ffi.so" "$destination/$abi/libwisp_ffi.so"
  done
  echo "== prebuilt core in place; rebuild with scripts/build.sh"
  exit 0
elif [[ $# != 0 ]]; then
  echo "Usage: $0 [--prebuilt <cargo-ndk-output-directory>]" >&2
  exit 2
fi

case ${WISP_RENDERER:-} in
  ''|vello) features=() ;;
  tiny-skia) features=(--no-default-features --features renderer-tiny-skia) ;;
  *) echo "!! WISP_RENDERER must be vello or tiny-skia, not $WISP_RENDERER" >&2; exit 2 ;;
esac

# shellcheck source=env.sh
. "$here/scripts/env.sh"

crate_dir="${WISP_FFI_CRATE:-$repo/crates/wisp-ffi}"
[ -f "$crate_dir/Cargo.toml" ] || {
  echo "!! no wisp-ffi crate at $crate_dir (set WISP_FFI_CRATE)" >&2
  exit 1
}

command -v cargo >/dev/null || { echo "!! cargo missing" >&2; exit 1; }
if ! command -v cargo-ndk >/dev/null; then
  echo "-- installing cargo-ndk"
  cargo install cargo-ndk --locked
fi
for target in aarch64-linux-android x86_64-linux-android; do
  rustup target list --installed | grep -qx "$target" || rustup target add "$target"
done

echo "== cargo ndk build ($crate_dir, renderer ${WISP_RENDERER:-vello})"
( cd "$crate_dir" && cargo ndk --platform 24 -t arm64-v8a -t x86_64 \
    -o "$destination" build --locked -j 4 -p wisp-ffi --release ${features[@]+"${features[@]}"} )

for abi in arm64-v8a x86_64; do
  so="$destination/$abi/libwisp_ffi.so"
  [ -f "$so" ] && file "$so" | sed 's/^/   /'
done
echo "== real core in place; rebuild with scripts/build.sh"
