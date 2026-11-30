# What was verified, and how to check it yourself

Numbers in the README come from here. Everything on this page was measured on 30 November 2026.
Where a result was only checked by a unit test, or not checked at all, it says so.

## Engines

Wisp has two engines that must behave the same: a TypeScript engine (the web player) and a Rust core
(native and WebAssembly). They share one conformance suite, and their output is compared frame by frame.

| Check | Result | Run it |
| --- | --- | --- |
| Unit and integration tests | 445 / 445 | `pnpm exec vitest run` |
| Conformance, TypeScript engine | 263 / 263 | `pnpm exec vitest run test/conformance` |
| Conformance, Rust core through WebAssembly | 263 / 263 | `pnpm wasm && WISP_ENGINE=wasm pnpm exec vitest run test/conformance` |
| Same frames from both engines | 19,459 / 19,459 identical within 1e-9 | `pnpm exec tsx src/core-wasm/parity.ts [document script]` |
| Random documents through both engines | 2,000 / 2,000 agree | `pnpm -s fuzz -- --cases 500 --spec 0.2` |

Notes:

- The frame comparison replays simulation scripts at 60 fps and compares every draw operation and every
  number in it. The default suite covers the baby (11 scripts), the weather widget, the hello examples and
  a text fixture: 12,642 frames. Mochi, the nine UI-kit components and the login-buddy proof add 6,817
  more. The largest difference seen anywhere was 4.1e-12.
- The fuzzer generates random valid documents and random input sequences, runs both engines and shrinks
  any disagreement to a minimal case. The 2,000 cases above are 500 at each feature level (0.1.7, 0.1.8,
  0.1.9, 0.2). Longer runs during development covered 12,000 documents with SVG arcs and 4,000 with
  cancelled presses, with no disagreement left.

## Web runtime size

`pnpm build:runtime` builds the standalone player and writes the sizes to `dist/SIZE.md`. The ESM bundle
(player, canvas renderer and engine) is about 30 KB with Brotli compression. The npm package ships the
same file.

## Native raster performance

The native renderer is a CPU rasterizer. On an Apple M4 Max, for the baby document:

- advancing the state machine and producing the display list: about 0.020 ms per frame;
- rasterizing: about 2.2 ms at 600 × 600 and 6.1 ms at 1200 × 1200.

The benchmark is `crates/wisp-raster/examples/frame_bench.rs` (`cargo run --release -p wisp-raster --example frame_bench -- examples/baby/baby.wisp.json`).
There is no GPU renderer yet, so heavier scenes cost more at phone resolution; see the phone numbers below.

## iOS

- Device: iPhone 18 Pro Simulator, iOS 27.2, Release build of `platforms/ios/Demo`.
- Baby: 4.84 ms per frame at 843 × 1185. Weather widget: 15.44 ms per frame at 873 × 1144. Each is the
  mean of 180 frames and includes advancing, rasterizing and presenting the image.
- The WispKit tests pass 8 / 8 against the real Rust library.
- Checked by hand on the simulator: touch-follow, every mood button, live text in the weather widget.
- Not tested: a physical iPhone or iPad.

Screenshots: `platforms/ios/out/final-*.png`.

## Android

- Device: Android 14 (API 34) arm64 emulator, 720 × 1280.
- Baby: about 3.7 ms per frame (3.2 to 5.0 sampled). Weather widget: about 10.7 ms. Both at 720 × 1232,
  including advancing, rasterizing and copying into the bitmap.
- 19 JVM unit tests pass (buffer bounds, colour order, touch mapping, thread ownership, cancel policy).
- Checked by hand on the emulator: touch-follow, mood buttons, live text, pause.
- Checked only by unit test or by reading the code: a cancelled touch end to end, launching with
  animations disabled in system settings, and a minified release build.
- Not tested: a physical Android device.

Screenshots: `platforms/android/out/final-*.png`.

## Studio

Studio was reviewed against a list of ten defects found in its first version; all ten are fixed. The
scenario panel was exercised with the baby's tour script and with a script that fails on purpose.
Screenshots: `studio/out/`.

## Clean checkout

On Linux, starting from a copy of the repository with no `node_modules`, `dist` or `target`: install,
run the 445 tests, build the WebAssembly core and run the 263 conformance cases through it, run the
browser tests, then open the showcase and the baby page in headless Chromium and confirm the canvases
paint with no console errors. All eight steps passed.

## The baby, in a real browser

The baby page was driven in headless Chromium with cursor movement shaped like a hand (ease in, ease
out, one event every 8 ms):

- it follows the cursor in all four directions and returns to rest;
- every mood button reaches its state and comes back;
- leaving the window for five seconds makes it cry, and coming back calms it;
- a straight cursor move at any speed never triggers the head shake, and a real shake (direction
  reversals) does.
