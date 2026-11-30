# Wisp

Wisp is an agent-first system for authoring and playing interactive vector animations. One readable JSON document holds the artwork, clips, layered state machine and pointer bindings. The CLI and MCP server let an agent validate, simulate and inspect rendered frames before handing that same document to a player.

The current contract is spec revision **0.1.9**, with live text in the **0.2 preview**. Native wrappers use C ABI revision **3** with **22** symbols. [Spec](docs/SPEC.md) · [C ABI](platforms/wisp.h)

## Install

The npm package is available as a local tarball. It has no registry release. The project owner has yet to choose a license.

From the repository root, build and pack it after installing the checkout's dependencies.

```sh
pnpm install --frozen-lockfile
pnpm build:npm
cd dist/npm
npm pack
```

From another project, run `npm install /path/to/wisp/dist/npm/wisp-anim-0.1.0.tgz`. A fresh install verified the JavaScript import, TypeScript declarations, and six CLI commands (`validate`, `lint`, `sim`, `sheet`, `render` and `schema`). Run `wisp dev` from the source checkout to open Studio.

## Quick starts

Run the shell examples from the repository root. Web, CLI, Studio and MCP share one setup with Node.js and pnpm.

```sh
pnpm install --frozen-lockfile
```

### Web

Build the standalone browser player and start a local server.

```sh
pnpm build:runtime
pnpm dev --host 127.0.0.1 --port 5177
```

Open the [showcase](http://127.0.0.1:5177/) or the [interactive baby](http://127.0.0.1:5177/examples/baby/index.html). The [UI kit](http://127.0.0.1:5177/#ui-kit) has nine live components with shared controls for dark and light previews. The same server also serves the standalone embed below.

Save this as `embed.html` in the repository root, open [the local page](http://127.0.0.1:5177/embed.html), and click the switch. To deploy it, serve the page, the ESM bundle and the JSON together at these relative paths. [Player API](docs/PLATFORMS.md#web)

```html
<!doctype html>
<meta charset="utf-8">
<canvas id="animation" style="width:300px;height:180px"></canvas>
<script type="module">
  import { load } from "./dist/wisp.player.min.js";
  await load("./examples/hello/toggle.wisp.json",
    document.querySelector("#animation"), { pointer: "canvas" });
</script>
```

### CLI

Validate the lamp, read its lint hints and replay the click test. The lamp has no idle motion, so lint emits the advisory `L211`. The sheet holds each state for a complete row. The final render sets `on=true` so the lamp lights up.

```sh
./bin/wisp.mjs validate examples/cookbook/toggle-lamp.wisp.json
./bin/wisp.mjs lint examples/cookbook/toggle-lamp.wisp.json
./bin/wisp.mjs sim examples/cookbook/toggle-lamp.wisp.json --script examples/cookbook/toggle-lamp.sim.json --check-continuity
mkdir -p out
./bin/wisp.mjs sheet examples/cookbook/toggle-lamp.wisp.json --states --frames 3 --scale 0.5 -o out/readme-toggle-lamp.png
./bin/wisp.mjs render examples/cookbook/toggle-lamp.wisp.json --set on=true --t 1 -o out/readme-toggle-lamp-on.png
```

Sim snapshots land in `out/` beside the script unless you set `--out dir`. Names are relative to the output directory. A single leading segment matching that directory's basename is stripped, so `cry.png` and `out/cry.png` both write to the default `out/cry.png`. Use `--force` to overwrite files or `--no-snapshots` to run assertions without writing images. For static labels, `wisp text` converts an author-supplied font into animatable glyph paths. [Example](examples/cookbook/text-stagger.wisp.json)

The 0.2 preview also supports live text. The counter renders `${value:0}` from an embedded TrueType subset. To refresh the subset in place, install FontTools so `pyftsubset` is on your PATH, then run these commands from the repository root. The embedded font is distributed under the SIL Open Font License. [Counter](examples/cookbook/counter.wisp.json) · [Font provenance and license](test/fixtures/fonts/README.md)

```sh
./bin/wisp.mjs font embed examples/cookbook/counter.wisp.json --name counter --file test/fixtures/fonts/WispTestSans-Regular.ttf --from-doc
./bin/wisp.mjs inspect examples/cookbook/counter.wisp.json --set value=17 --t 0.2
./bin/wisp.mjs sim examples/cookbook/counter.wisp.json --script examples/cookbook/counter.sim.json --check-continuity
```

### Studio

Open [the local Studio](http://127.0.0.1:5178/) and click the lamp in the stage. Edit the JSON in your editor to see the new version load. Studio also exposes inputs, states, the timeline and document diagnostics. [Studio verification](docs/VERIFICATION.md#studio)

```sh
pnpm wisp dev examples/cookbook/toggle-lamp.wisp.json --port 5178
```

### MCP

Configure your MCP client to launch the following stdio server with the repository root as its working directory. Call `wisp_validate` with `{"file":"examples/cookbook/toggle-lamp.wisp.json"}` to check the connection. [Client configuration and tool list](docs/MCP.md)

```sh
pnpm wisp mcp
```

### Tests and WASM

The full TypeScript suite includes browser-backed HTML export, video recording and font subsetting. Put FFmpeg, `ffprobe` and FontTools' `pyftsubset` on your PATH. From the repository root, install Playwright's Chromium and build the browser runtime before running the tests.

```sh
pnpm exec playwright install chromium
pnpm build:runtime
pnpm exec vitest run
```

To run the headless browser suite too:

```sh
pnpm exec playwright test
```

For the Rust core, build the WASM bindings and run the same conformance fixtures through the adapter. [Toolchain setup and commands](docs/PLATFORMS.md#wasm)

### iOS · WispKit

On an Apple silicon Mac with Xcode 27.2, Baton and rustup on your path, use Rust 1.93.0 for the iOS build. Xcode 27.2's archive tools can read this toolchain's LLVM bitcode. The demo build uses a generic Simulator destination and prints the built app path.

```sh
rustup toolchain install 1.93.0 --profile minimal --target aarch64-apple-ios,aarch64-apple-ios-sim
RUSTUP_TOOLCHAIN=1.93.0 ./platforms/ios/scripts/build-xcframework.sh real
./platforms/ios/scripts/run-on-simulator.sh --build-only
```

Add the local Swift package at `platforms/ios/WispKit` and add [`baby.wisp.json`](examples/baby/baby.wisp.json) as an app resource. Construct `try WispView(resource: "baby.wisp.json")` on the main actor and display it with `WispPlayerView(player: player)` in SwiftUI or embed the view directly in UIKit. [Full Swift example](platforms/ios/README.md#add-wisp-to-your-app)

### Android · wisp-android

The Kotlin View and Compose adapter are in the checkout. The Rust shared libraries were built for API 24 in both supported ABIs. The demo plays the baby through the Rust core on an Android 14 emulator.

Build the two Rust shared libraries using the [Android toolchain instructions](docs/PLATFORMS.md#android). Stage the built libraries in the library module. Set `WISP_ANDROID_LIBS` if you built them outside `target/android-jni`.

```sh
native=${WISP_ANDROID_LIBS:-target/android-jni}
for abi in arm64-v8a x86_64; do
  dst="platforms/android/wisp-android/src/main/jniLibs/$abi"
  mkdir -p "$dst" && cp "$native/$abi/libwisp_ffi.so" "$dst/" || exit
done
```

Open `platforms/android/` as a Gradle project in Android Studio. Use the `:demo` module as the integration example, or add `:wisp-android` as a project dependency, bundle your document under your app's assets and call `WispView(context).loadAsset("baby.wisp.json")` on the UI thread. [Android integration details](docs/PLATFORMS.md#android)

## Document format

This document draws a dot and starts the `main` layer in `idle`. The [toggle example](examples/hello/toggle.wisp.json) adds two poses, a boolean input and a click listener that switches between them. [Format reference](docs/FORMAT.md) · [Authoring guide](docs/AUTHORING.md) · [Agent skill](skills/wisp/SKILL.md)

```json
{
  "wisp": "0.1",
  "name": "dot",
  "artboard": { "width": 120, "height": 80 },
  "nodes": [
    { "id": "dot", "type": "ellipse", "cx": 60, "cy": 40, "rx": 14, "ry": 14, "fill": "#e86f51" }
  ],
  "machine": { "inputs": {}, "layers": [{ "name": "main", "initial": "idle", "states": { "idle": {} } }] }
}
```

## Architecture

```mermaid
flowchart LR
    doc["Wisp JSON"] --> ts["TypeScript engine"]
    doc --> rs["Rust engine"]
    ts --> list["Display list"]
    rs --> list
    suite["Shared conformance suite"] -.-> ts
    suite -.-> rs
    list --> canvas["Canvas 2D · web and Node"]
    list --> raster["tiny-skia · native and mobile"]
```

[Architecture and verification](docs/ARCHITECTURE.md) · [Platform API parity](docs/PLATFORMS.md) · [Comparison with Rive and Lottie](docs/COMPARISON.md)

## Measured baseline

| Measure | Result and source |
| --- | --- |
| Browser runtime | **29.69 KB Brotli** for ESM and **29.79 KB** for IIFE in the final clean-checkout build. See the generated [`dist/SIZE.md`](dist/SIZE.md) for your build. [Clean-checkout measurements](docs/VERIFICATION.md#clean-checkout) · [Size reporter](build/size-report.mjs) |
| Tests | **445/445** TypeScript unit and integration tests, with a clean typecheck. Both engines passed **263/263** shared conformance cases. [Fixtures](test/conformance) · [Final freeze verification](docs/VERIFICATION.md#engines) |
| Desktop TypeScript | **Under 1 ms/frame** for advance and display-list generation in the 60+ node test, averaged over 600 frames. [Benchmark](test/core/benchmark.test.ts) |
| Desktop Rust | Baby advance and display-list generation averaged **0.020 ms/frame** on M4 Max. Separate cached raster means were **2.17 ms** at 600 × 600 and **6.10 ms** at 1200 × 1200. [Benchmark method and results](docs/VERIFICATION.md#native-raster-performance) |
| iOS simulator | **4.84 ms/frame** for idle Baby at **843 × 1185** and **15.44 ms/frame** for clear Weather at **873 × 1144** on iPhone 18 Pro Simulator. The 180-frame means include advance, CPU raster, image copy and Core Animation submission. [Measurement and screenshots](docs/VERIFICATION.md#ios) |
| Android emulator | Baby averaged **about 3.7 ms/frame** (3.2–5.0 ms sampled) and Weather **10.7 ms/frame** (10.5–11.2 ms sampled) at **720 × 1232** on Android 14. The work includes advance, CPU raster and bitmap blit. [Final measurements](docs/VERIFICATION.md#android) |

## Status

| Scope | Status | Evidence |
| --- | --- | --- |
| Browser player | Done | Built ESM bundle and verified a canvas change on click. [Player tests](test/e2e) |
| Node CLI | Done | Validated, linted, simulated and rendered the lamp. [CLI examples](examples/cookbook) |
| Studio | Done | Opened the live document in the browser stage. [Studio review](docs/VERIFICATION.md#studio) |
| MCP | Done | Verified stdio discovery and document validation. [Tool contract](docs/MCP.md) |
| iOS simulator showcase | Done | Rust ABI 3 Release demo with Baby touch-follow and Weather live text. WispKit passed **8/8** tests against the real library. [iOS report](docs/VERIFICATION.md#ios) |
| TypeScript and Rust conformance and replay | Done | **263/263** on each engine and **12,642/12,642** matching display-list frames at 1e-9 tolerance. The maximum delta was 2.3e-13. [Final freeze verification](docs/VERIFICATION.md#engines) |
| Android emulator showcase | Done | Rust ABI 3 APK with Baby touch-follow and Weather live text. [Final run and screenshots](docs/VERIFICATION.md#android) |
| Differential fuzzing | Done | The final smoke matched **2,000/2,000** cases, 500 per spec level from 0.1.7 through 0.2. The longer runs matched **12,000/12,000** arc-enabled cases and **4,000/4,000** cancel-enabled cases. [Arc run](docs/VERIFICATION.md#engines) · [Cancel run](docs/VERIFICATION.md#engines) |
| Runtime text | 0.2 preview | TypeScript and Rust render dynamic text. The CLI subsets fonts and reports resolved strings. [Preview spec](docs/SPEC.md#18-text-02-preview) · [Counter](examples/cookbook/counter.wisp.json) |
| iOS hardware playback | Untested | The device archive passed the 22-symbol ABI check. [iOS report](docs/VERIFICATION.md#ios) |
| Reusable nested scene instances | Not started | Outside the 0.1 format. [Spec scope](docs/SPEC.md#15-not-in-01) |

Native playback verification used the iOS Simulator and Android emulator. Physical iOS and Android devices are untested.
