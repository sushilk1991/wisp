# Platforms

Every host reads the same `.wisp.json` document. API entries describe what the current wrappers expose. For verification status by platform, see the [README](../README.md#status).

Both native wrappers use C ABI revision 4 (24 symbols). They stop their frame callbacks while an animation is at rest and wake on the next input, pointer event or size change. They forward touch cancellation without moving the pointer or synthesizing a click. Native playback verification used the iOS Simulator and Android emulator. Physical devices are untested. Bones (spec revision 0.3.0) are in the Rust core that both wrappers link, and both libraries build with it, but no document with bones has been played inside the iOS or Android demo app yet. [Shared C header](../platforms/wisp.h) · [ABI verification](VERIFICATION.md#engines)

## Web

Serve the generated `dist/wisp.player.min.js` ESM bundle with your document. `load(source, canvas, options)` accepts JSON, a document object or a URL string. The player owns animation frames, Canvas 2D rendering, device-pixel sizing, optional pointer handling and the reduced-motion default. Use `player.destroy()` when removing it. The alternate IIFE build exposes `Wisp` and registers `<wisp-player>`. [Web quick start](../README.md#web) · [Player source](../src/player/index.ts) · [Bundle entry point](../build/runtime-entry.ts)

## Node

The CLI and MCP server embed the full TypeScript core. The CLI parses and lints JSON, drives deterministic simulations and renders with `@napi-rs/canvas`. For a programmatic host, the `wisp/core` source entry point exposes `parse`, `lint` and `createInstance`. Use a TypeScript-capable loader or bundle the source entry points for your application. Hosts using the core directly supply time, input and rendering. The Rust workspace also has a separate `wisp-native` executable for native validation, lint and raster commands. [TypeScript package](../package.json) · [CLI source](../src/cli/main.ts) · [Rust CLI](../crates/wisp-cli)

## iOS

WispKit is a local Swift package for iOS 15+. The real XCFramework bundles the shared C header and static Rust libraries for arm64 iOS devices and arm64 Simulator. `WispView` owns the instance, advances it on the main actor and submits premultiplied CPU-raster frames to Core Animation. ABI revision 4 adds `setString` and `isSettled`. The display link pauses at rest and resumes on interaction while playback is requested. `framesRendered` and `frameCallbacksReceived` expose the counts separately. Use `WispPlayerView` for SwiftUI. Read `states`, subscribe with `events()` or use the callbacks. Load failures expose structured diagnostics. [Package and app setup](../platforms/ios/README.md) · [Swift player](../platforms/ios/WispKit/Sources/WispKit/WispView.swift)

The [iOS quick start](../README.md#ios--wispkit) builds the XCFramework and compiles the demo for the generic Simulator destination. Passing a simulator UDID to the demo script selects a specific device for installation and launch.

The real library renders with vello_cpu. On an iPhone 18 Pro Simulator running iOS 27.2, the demo averaged 3.57 ms/frame for Baby at 843 × 1185, 3.49 ms/frame for the weather widget at 873 × 1144 and 3.51 ms/frame for the mascot page at 843 × 1185, each the mean of four runs of 180 frames (p95 4.7 to 4.8 ms). The tiny-skia reference renderer took 4.48, 5.32 and 11.29 ms/frame in the same session. These display-link frames include advance, raster, frame copy and layer submission; the raster alone takes about 0.9 ms when frames run back to back, and about 2.5 ms when it runs once per 120 Hz frame. Toggle received zero frame callbacks in five seconds in both settled states, with a tap waking it and moving it from off to on. The real WispKit suite passed 11/11. [Baby](../platforms/ios/out/vello-baby.png) · [Weather](../platforms/ios/out/vello-weather.png) · [Mascot](../platforms/ios/out/vello-mascot.png) · [Toggle off](../platforms/ios/out/abi4-toggle-off.png) · [Toggle on](../platforms/ios/out/abi4-toggle-on.png) · [Runtime text](../platforms/ios/out/abi4-text-after.png) · [Method and earlier figures](VERIFICATION.md#ios)

## Android

The `:wisp-android` library targets API 24 and later. Include the `arm64-v8a` and `x86_64` shared libraries under its `src/main/jniLibs/<abi>/`. Kotlin calls C ABI revision 4 through JNA. `WispView` loads an asset, raw resource or JSON text, advances on `Choreographer` and copies raster frames into a bitmap. `setString` sends text inputs and `isSettled` reports engine rest. The view stops posting frame callbacks at rest. `framesRendered` and `frameCallbacksReceived` expose the counts separately. The `:wisp-android-compose` module wraps that view with Compose lifecycle integration. Use `eventListener` and `statesListener` on the View or `onEvent` and `onStates` in Compose. [Gradle config](../platforms/android/wisp-android/build.gradle.kts) · [View](../platforms/android/wisp-android/src/main/java/ai/wisp/android/WispView.kt) · [Compose](../platforms/android/wisp-android-compose/src/main/java/ai/wisp/android/compose/Wisp.kt)

The real library renders with vello_cpu. On an Android 14 arm64 emulator (API 34) with two virtual cores, the demo averaged 1.27 ms/frame for Baby, 1.63 ms/frame for the weather widget and 1.56 ms/frame for the mascot page, all at 720 × 1232, each the mean of four runs of 180 frames (p95 1.6 to 2.6 ms). The tiny-skia reference renderer took 3.06, 5.97 and 7.83 ms/frame in the same session. These frames include advance, raster and the bitmap copy. Toggle received zero frame callbacks in five seconds in both settled states, with a tap waking it and moving it from off to on. All 27 wrapper unit tests and the native string instrumentation test passed against the vello library. [Baby](../platforms/android/out/vello-baby.png) · [Weather](../platforms/android/out/vello-weather.png) · [Mascot](../platforms/android/out/vello-mascot.png) · [Toggle off](../platforms/android/out/abi4-toggle-off.png) · [Toggle on](../platforms/android/out/abi4-toggle-on.png) · [Runtime text](../platforms/android/out/abi4-text-after.png) · [Method and earlier figures](VERIFICATION.md#android)

Install an Android NDK and set `ANDROID_NDK_HOME` to its directory. With Rust installed via rustup, run these from the repository root to produce the two libraries required by the [Android quick start](../README.md#android--wisp-android).

```sh
rustup target add aarch64-linux-android x86_64-linux-android
cargo install --locked -j 4 cargo-ndk --version 4.1.2
cargo ndk --platform 24 -t arm64-v8a -t x86_64 -o target/android-jni \
  build --locked -j 4 -p wisp-ffi --release
```

## WASM

With Rust installed via rustup, run these from the repository root. Put Cargo's binary directory on your path, normally `$HOME/.cargo/bin`. The `wasm-bindgen-cli` version must match the `wasm-bindgen` crate in the lockfile. [Rust lockfile](../Cargo.lock)

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked -j 4 wasm-bindgen-cli --version 0.2.105
pnpm wasm
WISP_ENGINE=wasm pnpm exec vitest run test/conformance
```

The `wasm` script builds `wisp-wasm` and generates JS and WASM files in `dist/core-wasm/`. A host calls `initWispWasm()` before using the adapter's synchronous `parse`, `lint` and `createInstance` methods. In Node, pass the WASM bytes during initialization. The host drives the clock and pointers, renders the returned display list with its renderer, and calls `dispose()` when finished. This engine adapter is separate from the standalone web player bundle. [Build script](../src/core-wasm/build.sh) · [Adapter](../src/core-wasm/index.ts)

The WASM build passes 392/392 shared conformance cases. [Verification](VERIFICATION.md#engines)

## Native raster shadows

The CPU rasterizer uses one horizontal and vertical box-blur pass for shadows. Canvas 2D uses a softer falloff, so shadow pixels can differ with the same display list. The native rasterizer scales blur and offsets from artboard units to device pixels with the viewport scale.

## API parity

| Capability | Web player | Node TypeScript core | iOS WispKit | Android | Rust WASM adapter |
| --- | --- | --- | --- | --- | --- |
| Load and validate | `load` or slim `parse` | `parse`, `lint`, `createInstance` | `WispView` with diagnostics | `loadDocument` or `Wisp.create` | `parse`, `lint`, `createInstance` |
| Boolean, number, string and trigger inputs | `set`, `fire` | `setInput`, `fire` | `setBool`, `setNumber`, `setString`, `fire` | `setBool`, `setNumber`, `setString`, `fire` | `setInput`, `fire` |
| Step and pointer | Automatic with optional manual calls via `instance` | Caller supplies `advance` and pointer calls | Display link and UIKit touch | View handles frames and touch; `Wisp` supports manual calls | Caller supplies `advance` and pointer calls |
| States and events | `instance.states()`, `on` | `states()`, `on` | `states`, callback or `AsyncStream` | `states()`, View callbacks or `drainEvents()` | `states()`, `on` |
| Display list and property reads | Via `instance` | `displayList()`, `value()` | Via the C ABI for custom hosts | `displayListJson()`, `valueJson()` on `Wisp` | `displayList()`, `value()` |
| Pixels | Canvas 2D | Separate Canvas renderer | Rust RGBA to Core Animation | Rust RGBA to bitmap | Host renderer |
| Teardown | `destroy()` | Drop references and unsubscribe | Release the view | View `release()` or `Wisp.close()` | `dispose()` |
