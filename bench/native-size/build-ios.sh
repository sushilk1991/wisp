#!/usr/bin/env bash
# Run inside the build queue. Uses one signing mode for a whole comparison.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=$1
profile=$2
mode=$3
scope=${4:-all}
mkdir -p "$work"
work=$(cd "$work" && pwd)
export IOS_BUILD_KEEP=1
export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/usr/bin/false
export CARGO_TARGET_DIR="$work/cargo"
unset WISP_RENDERER
export WISP_BUILD_WRAPPER=
apple_runner=(env)
if command -v ios-build >/dev/null; then
  apple_runner=(ios-build)
fi
xcode=("${apple_runner[@]}" xcodebuild)

signing=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO)
if [[ $mode == thinning && -n ${IOS_SIZE_TEAM:-} && -n ${IOS_SIZE_PROFILE:-} ]]; then
  signing=(CODE_SIGN_STYLE=Manual "DEVELOPMENT_TEAM=$IOS_SIZE_TEAM"
           "PROVISIONING_PROFILE_SPECIFIER=$IOS_SIZE_PROFILE"
           "CODE_SIGN_IDENTITY=${IOS_SIZE_CERTIFICATE:-Apple Development}")
  # Verify the existing key works headlessly before starting an archive.
  cp /usr/bin/true "$work/signing-probe"
  python3 - "$work/signing-probe" "${apple_runner[@]}" <<'PYTHON'
import os
import subprocess
import sys

identity = os.environ.get("IOS_SIZE_CERTIFICATE", "Apple Development")
subprocess.run(
    [*sys.argv[2:], "codesign", "--force", "--sign", identity, sys.argv[1]],
    stdin=subprocess.DEVNULL,
    check=True,
    timeout=15,
)
PYTHON
elif [[ $mode != unsigned ]]; then
  echo "Thinning needs IOS_SIZE_TEAM and IOS_SIZE_PROFILE from an existing development identity and provisioning profile." >&2
  exit 2
fi
mkdir -p "$work/source/platforms/ios/scripts"
for source in Cargo.toml Cargo.lock crates; do
  [[ -e "$work/source/$source" ]] || ln -s "$repo/$source" "$work/source/$source"
done
cp "$repo/platforms/wisp.h" "$work/source/platforms/"
cp "$repo/platforms/ios/scripts/build-xcframework.sh" "$work/source/platforms/ios/scripts/"
kit="$work/source/platforms/ios/WispKit"
mkdir -p "$kit"
cp "$repo/platforms/ios/WispKit/Package.swift" "$kit/"
for package_dir in Sources Tests; do
  [[ -e "$kit/$package_dir" ]] || ln -s "$repo/platforms/ios/WispKit/$package_dir" "$kit/$package_dir"
done
pack="$work/source/platforms/ios/scripts/build-xcframework.sh"
if [[ $profile == baseline ]]; then
  rustup target add aarch64-apple-ios aarch64-apple-ios-sim
  bash "$pack" real
  variants=(empty wisp rive)
  case $scope in
    all) ;;
    wisp) variants=(wisp) ;;
    empty-wisp) variants=(empty wisp) ;;
    *) echo "Unknown iOS build scope: $scope" >&2; exit 2 ;;
  esac
else
  # Retain the baseline simulator slice because this experiment measures device code only.
  IPHONEOS_DEPLOYMENT_TARGET=15.0 cargo build --manifest-path "$work/source/Cargo.toml" \
    --locked -j 4 -p wisp-ffi --release --target aarch64-apple-ios
  mkdir -p "$CARGO_TARGET_DIR/aarch64-apple-ios-sim"
  simulator="$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release"
  [[ -e "$simulator" ]] || ln -s "${NATIVE_SIZE_BASELINE:?}/cargo/aarch64-apple-ios-sim/release" "$simulator"
  bash "$pack" real --prebuilt "$CARGO_TARGET_DIR"
  variants=(wisp)
fi
for variant in "${variants[@]}"; do
  project="$work/ios/$variant"
  export NATIVE_SIZE_PROJECT="$project" NATIVE_SIZE_KIT="$kit"
  mkdir -p "$project/Sources"
  cp "$repo/bench/native-size/ios/SizeApp.swift" "$project/Sources/"
  cp "$repo/bench/native-size/ios/$variant.swift" "$project/Sources/RuntimeScreen.swift"
  python3 "$repo/bench/native-size/ios/project.py" "$variant"
  (cd "$project" && xcodegen generate)
  archive="$project/$mode.xcarchive"
  "${xcode[@]}" -project "$project/NativeSize.xcodeproj" -scheme NativeSize -configuration Release \
    -destination 'generic/platform=iOS' -jobs 4 -derivedDataPath "$work/derived" \
    -clonedSourcePackagesDirPath "$work/swift-packages" \
    -archivePath "$archive" "${signing[@]}" archive
  if [[ $mode == thinning ]]; then
    "${xcode[@]}" -exportArchive -archivePath "$archive" \
      -exportPath "$project/export" -exportOptionsPlist "$project/export.plist"
  fi
done
