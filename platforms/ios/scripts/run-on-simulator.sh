#!/bin/bash
set -euo pipefail

ios=$(cd "$(dirname "$0")/.." && pwd)
device=${1:-}
mode=${2:-}
if [[ $# == 1 && $device == --build-only ]]; then
    mode=--build-only
    destination="generic/platform=iOS Simulator"
    # A generic destination has no device architecture to select. Build only
    # the host slice, since the real XCFramework ships an arm64 simulator slice.
    architecture=(ARCHS="$(uname -m)")
elif [[ $# -le 2 && $device =~ ^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{4}-[A-Fa-f0-9]{12}$ ]] &&
     [[ -z $mode || $mode == --build-only ]]; then
    destination="platform=iOS Simulator,id=$device"
    architecture=(ONLY_ACTIVE_ARCH=YES)
else
    printf 'Usage: %s --build-only\n       %s <owned simulator UDID> [--build-only]\n' "$0" "$0" >&2
    exit 2
fi
if [[ ! -f "$ios/WispKit/Wisp.xcframework/Info.plist" ]]; then
    "$ios/scripts/build-xcframework.sh"
fi
configuration=${WISP_IOS_CONFIGURATION:-Release}
wrapper=()  # WISP_BUILD_WRAPPER: optional command prefix for xcodebuild; unset/empty/"off" = none
if [[ -n ${WISP_BUILD_WRAPPER:-} && $WISP_BUILD_WRAPPER != off ]]; then read -r -a wrapper <<< "$WISP_BUILD_WRAPPER"; fi
${wrapper[@]+"${wrapper[@]}"} xcodebuild \
    -project "$ios/Demo/WispDemo.xcodeproj" -scheme WispDemo \
    -configuration "$configuration" -destination "$destination" \
    -derivedDataPath "$ios/.build/demo" -jobs 2 "${architecture[@]}" CODE_SIGNING_ALLOWED=NO build
app="$ios/.build/demo/Build/Products/$configuration-iphonesimulator/WispDemo.app"
test -d "$app"
printf '%s\n' "$app"
if [[ $mode != --build-only ]]; then
    xcrun simctl bootstatus "$device" -b
    xcrun simctl install "$device" "$app"
    xcrun simctl launch "$device" so.wisp.demo
fi
