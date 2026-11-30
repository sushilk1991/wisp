"""Run on a booted arm64 simulator with a real WispKit XCFramework."""
import pathlib
import subprocess
import sys
import tempfile

root = pathlib.Path.cwd()
kit = root / "platforms/ios/WispKit"
slice_dir = kit / "Wisp.xcframework/ios-arm64-simulator"
view = (kit / "Sources/WispKit/WispView.swift").read_text()
markers = [
    ("let started = CACurrentMediaTime()", "FrameClocks.start = started"),
    ("wisp_advance(native.handle, dt)", "FrameClocks.afterAdvance = CACurrentMediaTime()"),
    ("UInt32(stride), fit.rawValue, clearRGBA) != 0 else { return nil }",
     "FrameClocks.afterRaster = CACurrentMediaTime()"),
    ("if let snapshot, let provider", "FrameClocks.afterCopy = CACurrentMediaTime()"),
    ("CATransaction.begin()", "FrameClocks.beforeSubmit = CACurrentMediaTime()"),
]
for marker, clock in markers:
    assert view.count(marker) == 1, marker
    before = marker.startswith(("if let snapshot", "CATransaction"))
    view = view.replace(marker, clock + "\n" + marker if before else marker + "\n" + clock)
with tempfile.TemporaryDirectory() as directory:
    temp = pathlib.Path(directory)
    (temp / "WispView.swift").write_text(view)
    sdk = subprocess.check_output(["xcrun", "--sdk", "iphonesimulator", "--show-sdk-path"], text=True).strip()
    exe = temp / "frame-probe"
    subprocess.run(["xcrun", "swiftc", "-O", "-parse-as-library", "-target", "arm64-apple-ios17.0-simulator",
                    "-sdk", sdk, "-I", slice_dir / "Headers", "-L", slice_dir, "-lwisp_ffi",
                    temp / "WispView.swift", kit / "Sources/WispKit/WispEvent.swift", "bench/ios.swift",
                    "-o", exe], check=True)
    subprocess.run(["xcrun", "simctl", "spawn", sys.argv[1], exe, root / "examples/baby/baby.wisp.json",
                    root / "examples/proof/weather/weather.wisp.json"], check=True)
