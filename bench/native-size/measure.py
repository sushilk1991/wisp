"""Read the release artifacts and print totals and changes from the empty app."""

import argparse
import re
import subprocess
import zipfile
from pathlib import Path

VARIANTS = ("empty", "wisp", "rive")
DEX = re.compile(r"classes\d*\.dex")
THINNING = re.compile(
    r"App size:\s*[\d.,]+\s*[KMGT]?B\s*compressed,\s*[\d.,]+\s*[KMGT]?B\s*uncompressed",
    re.IGNORECASE,
)
SIZE = re.compile(r"([\d.,]+)\s*([KMGT]?B)")


def checked_path(paths):
    found = list(paths)
    if len(found) != 1:
        raise ValueError(f"Expected exactly one artifact, found {found}")
    return found[0]


def android(work, variant, analyzer):
    apk = checked_path((work / "android/app/build/outputs/apk" / variant / "release").glob("*.apk"))
    answer = subprocess.check_output([analyzer, "apk", "download-size", str(apk)], text=True)
    download = int(answer.strip())
    with zipfile.ZipFile(apk) as package:
        members = [entry for entry in package.infolist() if not entry.is_dir()]
        unexpected = [
            entry.filename
            for entry in members
            if entry.filename.endswith((".riv", ".wisp.json"))
            or (entry.filename.startswith("lib/") and not entry.filename.startswith("lib/arm64-v8a/"))
        ]
        if unexpected:
            raise ValueError(f"{apk} has unexpected files or ABIs: {unexpected}")
        libraries = {
            entry.filename: entry.file_size
            for entry in members
            if entry.filename.startswith("lib/") and entry.filename.endswith(".so")
        }
        if variant != "empty" and not any(f"lib{variant}" in path for path in libraries):
            raise ValueError(f"{apk} does not contain the {variant} native library")
        dex = {entry.filename: entry.file_size for entry in members if DEX.fullmatch(entry.filename)}
        installed = sum(entry.file_size for entry in members)
    return download, installed, apk.stat().st_size, dex, libraries


def ios(work, variant, mode):
    project = work / "ios" / variant
    apps = project / f"{mode}.xcarchive/Products/Applications"
    app = checked_path(apps.glob("*.app"))
    executable = app / "NativeSize"
    archs = subprocess.check_output(["xcrun", "lipo", "-archs", str(executable)], text=True)
    if archs.strip() != "arm64":
        raise ValueError(f"{app}: expected only arm64, found {archs!r}")
    if mode == "thinning":
        report = checked_path((project / "export").glob("*Size*Report*.txt"))
        # Xcode gives the universal IPA the plain product name. Device variants add a suffix.
        variants = re.split(r"^Variant: *", report.read_text(), flags=re.MULTILINE)
        universal = next((block for block in variants if block.partition("\n")[0].strip() == "NativeSize.ipa"), "")
        first = THINNING.search(universal)
        if first is None:
            raise ValueError(f"Cannot read universal compressed and uncompressed App size in {report}")
        return tuple(
            round(float(value.replace(",", "")) * 1000 ** ["B", "KB", "MB", "GB", "TB"].index(unit.upper()))
            for value, unit in SIZE.findall(first.group())
        )
    archive = project / "unsigned-app.zip"
    archive.unlink(missing_ok=True)
    subprocess.run(["zip", "-q", "-X", "-9", "-y", "-r", str(archive), app.name], cwd=apps, check=True)
    with zipfile.ZipFile(archive) as package:
        installed = sum(entry.file_size for entry in package.infolist() if not entry.is_dir())
    return archive.stat().st_size, installed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--platform", choices=("android", "ios", "all"), default="all")
    parser.add_argument("--ios-mode", choices=("thinning", "unsigned"), default="unsigned")
    parser.add_argument("--apkanalyzer", default="apkanalyzer")
    parser.add_argument("--comparison-work", type=Path, help="Reuse empty and Rive from this verified comparison")
    args = parser.parse_args()
    work = args.work.resolve()
    comparison = args.comparison_work.resolve() if args.comparison_work else work
    manifest = Path(__file__).resolve().parents[2] / "crates/wisp-ffi/Cargo.toml"
    renderer = "vello_cpu" if 'default = ["renderer-vello"]' in manifest.read_text() else "tiny-skia"
    rows = {}
    android_details = {}
    reused = []
    if args.platform in ("android", "all"):
        for variant in VARIANTS:
            source = work
            if variant != "wisp" and not (work / "android/app/build/outputs/apk" / variant / "release").is_dir():
                source = comparison
            android_details[variant] = android(source, variant, args.apkanalyzer)
            if source != work:
                reused.append(f"Android {variant}")
        rows["Android"] = {variant: sizes[:2] for variant, sizes in android_details.items()}
    if args.platform in ("ios", "all"):
        rows["iOS"] = {}
        for variant in VARIANTS:
            source = work
            if variant != "wisp" and not (work / "ios" / variant / f"{args.ios_mode}.xcarchive").is_dir():
                source = comparison
            rows["iOS"][variant] = ios(source, variant, args.ios_mode)
            if source != work:
                reused.append(f"iOS {variant}")
    print("| Platform | App | Download (B) | Installed (B) | Added download (B) | Added installed (B) |")
    print("|---|---|---:|---:|---:|---:|")
    for platform, sizes in rows.items():
        base_download, base_installed = sizes["empty"]
        for variant, (download, installed) in sizes.items():
            print(f"| {platform} | {variant} | {download:,} | {installed:,} |"
                  f" {download - base_download:,} | {installed - base_installed:,} |")
    if android_details:
        print("\nAndroid arm64-v8a, release APKs, R8 and resource shrinking. Download is apkanalyzer apk "
              "download-size. Installed is the sum of the APK entries' uncompressed sizes.")
        print(f"Rive Android 11.17.0. Wisp uses the {renderer} renderer.")
        for variant, (_, _, apk, dex, libraries) in android_details.items():
            print(f"  {variant}: APK={apk:,} B, DEX={sum(dex.values()):,} B {dex}, native={libraries}")
    if "iOS" in rows:
        method = (
            "Xcode App Thinning's universal App size, compressed / uncompressed."
            if args.ios_mode == "thinning"
            else "unsigned arm64 .app, ZIP -9 download estimate and logical file bytes installed."
        )
        print(f"\niOS Release for device arm64: {method} Rive iOS 6.31.0.")
        kind = work / "source/platforms/ios/WispKit/Wisp.xcframework/wisp-build-kind"
        print(f"Wisp XCFramework build kind: {'; '.join(kind.read_text().splitlines())}.")
    if reused:
        print(f"\nReused release artifacts from {comparison}: {', '.join(reused)}.")
    print("\nRive includes text shaping, audio, layout, scripting and a GPU renderer. "
          "Wisp's CPU renderer has a narrower scope.")


if __name__ == "__main__":
    main()
