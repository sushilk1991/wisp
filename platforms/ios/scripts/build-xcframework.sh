#!/bin/bash
set -euo pipefail

ios=$(cd "$(dirname "$0")/.." && pwd)
wisp=$(cd "$ios/../.." && pwd)
# WISP_BUILD_WRAPPER: an optional command prefix (for example a local job queue) that runs
# this whole build, Rust and stub packaging alike; unset, empty or "off" builds directly.
if [[ ${1:-} != --build ]]; then
    if [[ -n ${WISP_BUILD_WRAPPER:-} && $WISP_BUILD_WRAPPER != off ]]; then
        read -r -a wrapper <<< "$WISP_BUILD_WRAPPER"
        exec "${wrapper[@]}" "$0" --build "$@"
    fi
    set -- --build "$@"
fi
shift
mode=${1:-}
if [[ -z $mode ]]; then
    mode=stub
    if [[ -f "$wisp/crates/wisp-ffi/Cargo.toml" ]]; then
        mode=real
    fi
fi
prebuilt=
if [[ $mode == real && ${2:-} == --prebuilt && $# == 3 ]]; then
    prebuilt=$(cd "$3" && pwd)
elif [[ ( $mode != stub && $mode != real ) || $# -gt 1 ]]; then
    echo "Usage: $0 [stub|real [--prebuilt <cargo-target-directory>]]" >&2
    exit 2
fi
work=$(mktemp -d "$ios/.build-xcframework.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/include" "$work/device" "$work/simulator"
cp "$wisp/platforms/wisp.h" "$work/include/"
cat > "$work/include/module.modulemap" <<'MAP'
module Wisp {
    header "wisp.h"
    export *
}
MAP

if [[ $mode == stub ]]; then
    compile() {
        local sdk=$1
        local target=$2
        local output=$3
        local sdk_path
        sdk_path=$(xcrun --sdk "$sdk" --show-sdk-path)
        xcrun --sdk "$sdk" clang -target "$target" -isysroot "$sdk_path" \
            -std=c11 -O2 -Wall -Wextra -Werror -I "$work/include" \
            -c "$ios/stub/wisp_stub.c" -o "$output.o"
        xcrun libtool -static -o "$output" "$output.o"
    }
    compile iphoneos arm64-apple-ios15.0 "$work/device/libwisp_ffi.a"
    compile iphonesimulator arm64-apple-ios15.0-simulator "$work/simulator/arm64.a"
    compile iphonesimulator x86_64-apple-ios15.0-simulator "$work/simulator/x86_64.a"
    xcrun lipo -create "$work/simulator/arm64.a" "$work/simulator/x86_64.a" \
        -output "$work/simulator/libwisp_ffi.a"
elif [[ -n $prebuilt ]]; then
    cp "$prebuilt/aarch64-apple-ios/release/libwisp_ffi.a" "$work/device/"
    cp "$prebuilt/aarch64-apple-ios-sim/release/libwisp_ffi.a" "$work/simulator/"
else
    # WISP_RENDERER: unset, empty or "vello" keeps wisp-ffi's default features (vello_cpu);
    # "tiny-skia" builds the reference renderer instead.
    case ${WISP_RENDERER:-} in
        ''|vello) features=() ;;
        tiny-skia) features=(--no-default-features --features renderer-tiny-skia) ;;
        *) echo "WISP_RENDERER must be vello or tiny-skia, not $WISP_RENDERER" >&2; exit 2 ;;
    esac
    manifest="$wisp/Cargo.toml"
    [[ -f $manifest && -f "$wisp/crates/wisp-ffi/Cargo.toml" ]] ||
        { echo "Rust workspace or wisp-ffi crate not found under $wisp" >&2; exit 1; }
    cd "$wisp"
    export IPHONEOS_DEPLOYMENT_TARGET=15.0
    export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-dist/rust-native}"
    for target in aarch64-apple-ios aarch64-apple-ios-sim; do
        cargo build --locked -j 4 -p wisp-ffi --release --target "$target" ${features[@]+"${features[@]}"}
    done
    cp "$CARGO_TARGET_DIR/aarch64-apple-ios/release/libwisp_ffi.a" "$work/device/"
    cp "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libwisp_ffi.a" "$work/simulator/"
fi

# Compare each archive slice with the public ABI before replacing the installed build.
sed -En '/^(const|void|double|int|uint32_t|WispInstance)[[:space:]]/ s/.*(wisp_[[:alnum:]_]+)\(.*/_\1/p' \
    "$work/include/wisp.h" | LC_ALL=C sort -u > "$work/required-symbols"
test -s "$work/required-symbols"
for archive in "$work"/{device,simulator}/libwisp_ffi.a; do
    for arch in $(xcrun lipo -archs "$archive"); do
        xcrun nm -arch "$arch" -gUj "$archive" | LC_ALL=C sort -u > "$work/exported-symbols"
        LC_ALL=C comm -23 "$work/required-symbols" "$work/exported-symbols" > "$work/missing-symbols"
        if [[ -s "$work/missing-symbols" ]]; then
            echo "Missing public Wisp symbols in $archive ($arch):" >&2
            cat "$work/missing-symbols" >&2
            exit 1
        fi
    done
done

xcodebuild -create-xcframework \
    -library "$work/device/libwisp_ffi.a" -headers "$work/include" \
    -library "$work/simulator/libwisp_ffi.a" -headers "$work/include" \
    -output "$work/Wisp.xcframework"
printf '%s\n' "$mode" > "$work/Wisp.xcframework/wisp-build-kind"
if [[ $mode == real && -z $prebuilt ]]; then
    printf 'renderer %s\n' "${WISP_RENDERER:-vello}" >> "$work/Wisp.xcframework/wisp-build-kind"
fi
destination="$ios/WispKit/Wisp.xcframework"
if [[ -e $destination ]]; then
    mv "$destination" "$work/previous.xcframework"
fi
if ! mv "$work/Wisp.xcframework" "$destination"; then
    if [[ -e "$work/previous.xcframework" ]] && ! mv "$work/previous.xcframework" "$destination"; then
        trap - EXIT
        echo "Previous XCFramework is preserved at $work/previous.xcframework" >&2
    fi
    exit 1
fi
printf 'Installed %s XCFramework at %s (%s ABI symbols per slice)\n' \
    "$(paste -sd ' ' "$destination/wisp-build-kind")" "$destination" "$(wc -l < "$work/required-symbols" | awk '{print $1}')"
