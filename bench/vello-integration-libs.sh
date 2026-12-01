#!/usr/bin/env bash
# wisp-ffi for the host and the four mobile targets, with each renderer feature:
#   * stripped shared-library sizes (what an app pays in code) -> out/lib-sizes.tsv
#   * the four mobile libraries with the default feature, staged with SHA-256 sums in
#     out/libs/ (iOS: static archives as build-xcframework.sh packages them; Android: the
#     stripped .so files cargo-ndk would copy into jniLibs/), each checked to export exactly
#     the functions declared in platforms/wisp.h.
#
#   bash bench/vello-integration-libs.sh
#
# Needs macOS with Xcode (Apple targets), the Android NDK (ANDROID_NDK_HOME or
# ANDROID_NDK_ROOT, or the newest NDK under $ANDROID_HOME/ndk), and a Rust toolchain with
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android x86_64-linux-android
# If the cargo and rustc first on PATH lack those targets (a system Rust next to a separate
# rustup install), set RUST_TOOLCHAIN_BIN to the toolchain's bin directory: cargo runs the
# rustc it finds on PATH, so that directory is put first.
# WISP_BUILD_WRAPPER: optional command prefix for each cargo build (for example a local job
# queue or `nice -n 10`); unset, empty or `off` runs cargo directly.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"
if [[ -n ${RUST_TOOLCHAIN_BIN:-} ]]; then
  export PATH="$RUST_TOOLCHAIN_BIN:$PATH" RUSTC="$RUST_TOOLCHAIN_BIN/rustc"
fi
wrapper=()
if [[ -n ${WISP_BUILD_WRAPPER:-} && $WISP_BUILD_WRAPPER != off ]]; then
  read -ra wrapper <<<"$WISP_BUILD_WRAPPER"
fi
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$repo/target/integration-libs}
export IPHONEOS_DEPLOYMENT_TARGET=15.0
NDK=${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}
if [[ -z $NDK ]]; then
  sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
  [[ -n $sdk && -d $sdk/ndk ]] && NDK=$(ls -d "$sdk"/ndk/* | sort -V | tail -1)
fi
[[ -n $NDK && -d $NDK ]] || { echo "Android NDK not found: set ANDROID_NDK_HOME" >&2; exit 1; }
NDKBIN=$(ls -d "$NDK"/toolchains/llvm/prebuilt/*/bin | head -1)
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$NDKBIN/aarch64-linux-android24-clang"
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$NDKBIN/x86_64-linux-android24-clang"
export CC_aarch64_linux_android="$NDKBIN/aarch64-linux-android24-clang"
export CC_x86_64_linux_android="$NDKBIN/x86_64-linux-android24-clang"
export AR_aarch64_linux_android="$NDKBIN/llvm-ar" AR_x86_64_linux_android="$NDKBIN/llvm-ar"

targets=(aarch64-apple-darwin aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android x86_64-linux-android)
features=(renderer-vello renderer-tiny-skia)
out=out
mkdir -p "$out/libs"
# The public functions, from the header every wrapper compiles against.
sed -En '/^(const|void|double|int|uint32_t|WispInstance)[[:space:]]/ s/.*(wisp_[[:alnum:]_]+)\(.*/\1/p' \
  platforms/wisp.h | LC_ALL=C sort -u >"$out/libs/wisp.h.symbols"
expected=$(wc -l <"$out/libs/wisp.h.symbols" | tr -d ' ')

sizes="$out/lib-sizes.tsv"
printf 'target\tfeature\tstripped_bytes\n' >"$sizes"
for feature in "${features[@]}"; do
  for target in "${targets[@]}"; do
    dir="$CARGO_TARGET_DIR/$feature"
    ${wrapper[@]+"${wrapper[@]}"} cargo build --locked -j 4 --quiet --release -p wisp-ffi \
      --no-default-features --features "$feature" --target "$target" --target-dir "$dir"
    release="$dir/$target/release"
    case $target in
      *android*) shared="$release/libwisp_ffi.so"; strip_cmd=("$NDKBIN/llvm-strip" --strip-all) ;;
      *) shared="$release/libwisp_ffi.dylib"; strip_cmd=(strip -x) ;;
    esac
    stripped="$release/libwisp_ffi.stripped"
    "${strip_cmd[@]}" -o "$stripped" "$shared"
    printf '%s\t%s\t%s\n' "$target" "$feature" "$(wc -c <"$stripped" | tr -d ' ')" | tee -a "$sizes"
  done
done

# Stage the default-feature mobile libraries and check their exports.
stage() { # <target> <staged name> <file>
  mkdir -p "$out/libs/$1"
  cp "$3" "$out/libs/$1/$2"
}
default="$CARGO_TARGET_DIR/renderer-vello"
stage aarch64-apple-ios libwisp_ffi.a "$default/aarch64-apple-ios/release/libwisp_ffi.a"
stage aarch64-apple-ios-sim libwisp_ffi.a "$default/aarch64-apple-ios-sim/release/libwisp_ffi.a"
stage arm64-v8a libwisp_ffi.so "$default/aarch64-linux-android/release/libwisp_ffi.stripped"
stage x86_64 libwisp_ffi.so "$default/x86_64-linux-android/release/libwisp_ffi.stripped"

report="$out/libs/SYMBOLS.txt"
: >"$report"
for lib in "$out"/libs/*/libwisp_ffi.*; do
  case $lib in
    # Static archives also carry Rust's own global symbols; the public ones are wisp_*.
    # (nm exits non-zero on archive members without symbols; the listing is still complete.)
    *.a) exported=$({ xcrun nm -gUj "$lib" 2>/dev/null || true; } | sed -n 's/^_\(wisp_.*\)/\1/p' | LC_ALL=C sort -u) ;;
    # A shared library's dynamic symbol table is its whole interface.
    *.so) exported=$("$NDKBIN/llvm-nm" -D --defined-only --format=just-symbols "$lib" | LC_ALL=C sort -u) ;;
  esac
  count=$(printf '%s\n' "$exported" | grep -c . || true)
  extra=$(LC_ALL=C comm -13 "$out/libs/wisp.h.symbols" <(printf '%s\n' "$exported"))
  missing=$(LC_ALL=C comm -23 "$out/libs/wisp.h.symbols" <(printf '%s\n' "$exported"))
  status=ok
  if [[ $count != "$expected" || -n $extra || -n $missing ]]; then status=MISMATCH; fi
  printf '%s\t%s exported, %s declared\t%s\n' "${lib#"$out"/libs/}" "$count" "$expected" "$status" | tee -a "$report"
  [[ -n $extra ]] && printf '  extra: %s\n' $extra | tee -a "$report"
  [[ -n $missing ]] && printf '  missing: %s\n' $missing | tee -a "$report"
done
(cd "$out/libs" && shasum -a 256 */libwisp_ffi.* >SHA256SUMS && cat SHA256SUMS)
! grep -q MISMATCH "$report"
