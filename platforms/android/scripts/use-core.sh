#!/usr/bin/env bash
# Swap the stub for the real engine: build wisp-ffi for both Android ABIs with
# cargo-ndk and copy the resulting libwisp_ffi.so into jniLibs/.
#
#   bash scripts/use-core.sh
#
# Requires the Rust toolchain plus `rustup target add` for the two Android
# targets and `cargo install cargo-ndk`; this script installs them once.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../../.." && pwd)"      # repo root (android → platforms → wisp → repo)
# shellcheck source=env.sh
. "$here/scripts/env.sh"

crate_dir="${WISP_FFI_CRATE:-$repo/wisp/crates/wisp-ffi}"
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

echo "== cargo ndk build ($crate_dir)"
( cd "$crate_dir" && cargo ndk --platform 24 -t arm64-v8a -t x86_64 \
    -o "$here/wisp-android/src/main/jniLibs" build --locked -j 4 -p wisp-ffi --release )

for abi in arm64-v8a x86_64; do
  so="$here/wisp-android/src/main/jniLibs/$abi/libwisp_ffi.so"
  [ -f "$so" ] && file "$so" | sed 's/^/   /'
done
echo "== real core in place; rebuild with scripts/build.sh"
