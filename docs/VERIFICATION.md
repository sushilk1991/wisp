# What was verified, and how to check it yourself

Numbers in the README come from here. Everything on this page was measured on 30 November 2026, or on 1 December 2026 where it says so.
Where a result was only checked by a unit test, or not checked at all, it says so.

## Engines

Wisp has two engines that must behave the same: a TypeScript engine (the web player) and a Rust core
(native and WebAssembly). They share one conformance suite, and their output is compared frame by frame.

| Check | Result | Run it |
| --- | --- | --- |
| Unit and integration tests | 757 / 757 | `pnpm exec vitest run` |
| Conformance, TypeScript engine | 392 / 392 | `pnpm exec vitest run test/conformance` |
| Conformance, Rust core through WebAssembly | 392 / 392 | `pnpm wasm && WISP_ENGINE=wasm pnpm exec vitest run test/conformance` |
| Same frames from both engines | 70,273 / 70,273 identical within 1e-9 | `pnpm exec tsx src/core-wasm/parity.ts [document script]` |
| Random documents through both engines | 3,500 / 3,500 agree | `pnpm -s fuzz -- --cases 500 --spec 0.2.5` |

Notes:

- The frame comparison replays simulation scripts at 60 fps and compares every draw operation and every
  number in it, plus whether each engine says the animation is at rest. Run with no arguments it replays a
  default set of 24 scripts (14,586 frames). The figure above is every simulation script in `examples/`,
  131 of them, each replayed against its own document. The largest difference seen anywhere was 4.1e-12.
- That replay is how two real disagreements were found before this revision shipped. One was a stroke
  trimmed to almost nothing, which one engine drew as a dot and the other skipped; the spec now says where
  the line is (revision 0.2.4). Neither had been caught by the conformance suite or the fuzzer, and the
  fuzzer now generates that case.
- The fuzzer generates random valid documents and random input sequences, runs both engines and shrinks
  any disagreement to a minimal case. The 3,500 cases above are 500 at each feature level (0.1.7, 0.1.8,
  0.1.9, 0.2, 0.2.1, 0.2.2, 0.2.5); another 500 malformed documents per level check that neither parser crashes.
- The web player has its own small parser, and the first release of components shipped without teaching
  it about component instances: the engine and the command-line tool accepted the mascot, the standalone
  player rejected it. Every example is now also run through that parser, generated documents are checked
  against it at every feature level, and a browser test loads a component document through the built
  player file and through an exported HTML page.
- Both phone libraries export the 24 symbols of C ABI revision 4 (`platforms/wisp.h`).

### Rust bones, skinning and constraints (spec revision 0.3.0, 1 December 2026)

The shared suite passes 392 / 392 tests through WebAssembly, including all 73 bone tests.
The default frame comparison covers 14,586 frames across 24 scripts. It compares bone rotations and
artboard-space tips in addition to display lists and rest state for rigged documents.

| Rig fixture | Frames matched | Largest absolute difference |
| --- | ---: | ---: |
| Bones showcase | 901 / 901 | 1.43e-12 |
| IK at full reach, the pivot and just beyond reach | 91 / 91 | 0 |
| IK under a rotated and non-uniformly scaled parent | 97 / 97 | 2.84e-14 |
| Follow chain driven by a jump | 193 / 193 | 9.24e-14 |

Run the comparison with `pnpm exec tsx src/core-wasm/parity.ts`. Run
`pnpm -s fuzz -- --cases 500 --spec 0.3.0` for the revision's 500 differential cases
and 500 malformed inputs. The differential run compares the two engines. The malformed-input run
checks the TypeScript core validator and standalone player parser.

On an Apple M5 Pro, the Rust bones showcase (14 bent paths, 15 bones, 7 constraints) took 20.7 µs per
60 Hz step in release mode; the first, plainer showcase the port was made against took 13.78 µs.
The same pointer sweep measured 14.91 → 14.68 µs for Baby and 12.53 → 12.48 µs for Mochi,
both without bones. These are the best times across interleaved baseline and port blocks, with seven
3,000-step samples per block. Measurements include display-list readback and exclude rasterization.
Run `cargo run --locked --release -p wisp-core --example step_cost -- examples/bones/bones.wisp.json`.

The phone libraries build from this core: `platforms/ios/scripts/build-xcframework.sh real` writes the
XCFramework (device and simulator slices, 24 ABI symbols in each) and
`bash platforms/android/scripts/use-core.sh` the arm64-v8a and x86_64 shared libraries. The CPU
rasterizer they draw with has a test that bends a skinned line, run on the build machine. Not tested:
a document with bones inside the iOS or Android demo app, on a simulator, an emulator or a phone. The
iOS and Android sections below predate bones.

## Command-line speed

An agent runs the command-line tool after every edit, so its start-up time is part of the product. The
tool now runs from a prebuilt bundle (`pnpm install` builds it, and `bin/wisp.mjs` rebuilds it when a
source file is newer) and loads the renderer, fonts and the MCP server only for commands that use them.
Median wall time on an Apple M4 Max laptop, before and after, same engine, the baby document:

| Command | Before | After |
| --- | --- | --- |
| `validate` | 334 ms | 38 ms |
| `lint` | 339 ms | 47 ms |
| `schema --search trim` | 325 ms | 27 ms |
| `sim` with the continuity check (one 20-step script) | 634 ms | 343 ms |
| `render` one frame | 399 ms | 148 ms |
| `sheet --states` | 1,607 ms | 839 ms |
| `check`: validate, lint and all 12 scripts (91 expectations) | new | 621 ms |

On a 4-core Linux machine `validate` takes 67 to 96 ms after a clean `pnpm install`. Run
`node bench/cli.mjs` for every command on your own machine.

## Web runtime size

`pnpm build:runtime` builds the standalone player and writes the sizes to `dist/SIZE.md`. The ESM bundle
(player, canvas renderer and engine) is 38.8 KB with Brotli compression (39,767 bytes: 40 kB in decimal
units), measured on 1 December 2026. It was
29.7 KB before components, runtime strings and rest detection were added and 36.5 KB when they first
shipped; moving the error explanations that only an author needs out of the player brought it back down
(32.8 KB), and shrink-to-fit text added 0.2 KB. Bones, skinning and inverse kinematics added 5.8 KB in
0.3.0 (33.0 KB before).
The npm package ships the same file.

The same pass made the TypeScript engine faster. One engine step of the baby takes 0.048 ms on an Apple
M4 Max, down from 0.199 ms; a moving toggle takes 0.009 ms, down from 0.015 ms
(`pnpm -s bench baby`, `advanceMs`). What the command-line tool tells an author did not change. In a
one-time comparison, 9,537 test documents (the examples and systematic breakages of them, 7,807 of which
are rejected with an error) produced the same 12,126 messages from the old and the new engine: same code,
location, text and hint. A test now holds every message template in place
(`test/core/diagnostic-messages.test.ts`).

## Native app size

What a runtime adds to an otherwise empty phone app, measured with one method on 1 December 2026 for
Wisp and 30 November 2026 for Rive. Each row is the app with one runtime view on screen minus the same app without it. No app
contains an animation file.

| Platform | Runtime | Added to download | Added installed |
| --- | --- | ---: | ---: |
| Android, arm64-v8a | Wisp at f0f43a5 | 1,137,604 B (1.14 MB) | 2,545,863 B (2.55 MB) |
| Android, arm64-v8a | `rive-android` 11.17.0 | 3,260,700 B (3.26 MB) | 8,591,876 B (8.59 MB) |
| iOS, arm64 | Wisp at f0f43a5 | 992,172 B (0.99 MB) | 2,169,144 B (2.17 MB) |
| iOS, arm64 | `RiveRuntime` 6.31.0 | 2,341,258 B (2.34 MB) | 5,790,657 B (5.79 MB) |

- Android: release APKs, R8 and resource shrinking on, one ABI. Download is the `apkanalyzer apk
  download-size` estimate; installed is the sum of the APK entries' uncompressed sizes. Wisp's native
  library is 2,139,568 B and it brings a 157,720 B JNA dispatch library; Rive's is 6,368,360 B plus a
  1,292,904 B shared C++ standard library.
- iOS: unsigned Release archives built with `CODE_SIGNING_ALLOWED=NO`. Download is the size of the `.app`
  zipped at the highest level, an estimate; installed is the `.app`'s file bytes. Apple's App Thinning
  report needs a signed export and was not available, so the same unsigned method was used for all three
  apps.
- Rive publishes about 1.67 MB download and 4.66 MB installed for iOS (from App Thinning) and 2.40 MB and
  7.03 MB for Android arm64, on a [page](https://rive.app/docs/runtimes/runtime-sizes) dated January 2026.
  Its Android figures exclude the scripting engine, which the current package includes. Our Rive figures
  are larger than those, so the ratios quoted in the README would be smaller against Rive's own numbers:
  Wisp's download cost is 47 percent of Rive's published Android figure and 59 percent of its iOS one.
- Rive's runtime includes text shaping, audio, layout, scripting and a GPU renderer. Wisp's does not.
- Not tested: a physical phone, App Store or Play Store delivery, other ABIs.

`bash bench/native-size/run.sh` rebuilds the apps and prints the table; see
[`bench/native-size/README.md`](../bench/native-size/README.md) for the toolchain.

## Native raster performance

The iOS and Android libraries render with vello_cpu, a CPU rasterizer, by default. The tiny-skia renderer
stays available as a reference build (`renderer-tiny-skia`). Through the C ABI on an Apple M5 Pro, with
frames run back to back (300 frames after 60 warm-up frames, `bench/ffi_frame_bench.c`), rasterizing takes:

| Document | Size | tiny-skia | vello_cpu |
|---|---|---:|---:|
| Baby | 843 × 1185 | 2.66 ms | 0.89 ms |
| Weather widget | 873 × 1144 | 3.37 ms | 0.84 ms |
| Mascot page | 843 × 1185 | 7.38 ms | 0.84 ms |

Advancing the engine adds 0.01 to 0.13 ms. This benchmark drives a lighter input script than the renderer's own harness in `bench/README.md` (no forced states, so the baby keeps one mood), so its times are lower than that table's. A phone app does not run frames back to back, so its frame
cost is higher; the iOS and Android sections below give the in-app figures. `bench/README.md` has the
renderer's own benchmarks, fidelity checks and its steady-state allocation test.

The tiny-skia reference renderer, on an Apple M4 Max, for the baby document:

- advancing the state machine and producing the display list: about 0.020 ms per frame;
- rasterizing: about 2.2 ms at 600 × 600 and 6.1 ms at 1200 × 1200.

The benchmark is `crates/wisp-raster/examples/frame_bench.rs` (`cargo run --release -p wisp-raster --example frame_bench -- examples/baby/baby.wisp.json`).
There is no GPU renderer yet, so heavier scenes cost more at phone resolution; see the phone numbers below.

Since this revision the renderer keeps the unchanging start of a frame (a static shadow, a clipped
background) between frames. On a 4-core Linux machine the weather widget's raster time at 873 × 1144 fell
from 25.4 ms to 6.4 ms per frame; the baby (4.9 ms at 843 × 1185) and Mochi are unchanged. The cached
output was compared with the uncached renderer over 37,320 frames of the baby, Mochi and the weather
widget at three sizes and through resizes: no byte differs
(`cargo run --release -p wisp-raster --example frame_bench -- --verify-cache <document>`).

## iOS

- Device: iPhone 18 Pro Simulator, iOS 27.2, Release build of `platforms/ios/Demo`.
- Baby: 4.84 ms per frame at 843 × 1185. Weather widget: 15.44 ms per frame at 873 × 1144. Each is the
  mean of 180 frames and includes advancing, rasterizing and presenting the image.
- The WispKit tests pass 8 / 8 against the real Rust library.
- Checked by hand on the simulator: touch-follow, every mood button, live text in the weather widget.
- Not tested: a physical iPhone or iPad; a document with bones (spec revision 0.3.0).

Screenshots: `platforms/ios/out/final-*.png`.

With C ABI revision 4 (this revision): on the same simulator the baby averaged 5.00 ms per frame over 180
frames at 843 × 1185 after ten warm-up frames. The WispKit suite passes 11 / 11. A toggle at rest received
zero display-link callbacks and rendered zero frames over five seconds in each state, and woke and switched
on a tap. A text demo showed a new title set through `setString`. Screenshots:
`platforms/ios/out/abi4-*.png`.

With the vello_cpu renderer (this release): on an iPhone 18 Pro Simulator (iOS 27.2) on an Apple M5 Pro
host, with the two renderers' demo apps interleaved in one session (four runs each, 180 frames after ten
warm-up frames), the display-link frame (advance, raster, frame copy and layer submission) averaged:

| Document | Size | tiny-skia | vello_cpu (p95) |
|---|---|---:|---:|
| Baby | 843 × 1185 | 4.48 ms | 3.57 ms (4.74) |
| Weather widget | 873 × 1144 | 5.32 ms | 3.49 ms (4.78) |
| Mascot page | 843 × 1185 | 11.29 ms | 3.51 ms (4.67) |

The WispKit suite passes 11 / 11 against the vello library. Inside the same simulator, timed through the C
ABI (`bench/ffi_frame_bench.c` started with `xcrun simctl spawn`), vello rasterizes these frames in 0.85 to
0.90 ms when they run back to back, as on the macOS host. When the same benchmark sleeps out each display
period, the raster takes 2.4 to 2.5 ms at 120 Hz and 3.2 to 3.3 ms at 60 Hz; tiny-skia's baby goes from
2.8 to 3.7 and 4.8 ms. The likely reason (not profiled) is that a burst of about a millisecond per frame
does not keep the CPU at full clock. The in-app table, not the back-to-back raster, is what an app sees.
The per-frame copy of the finished frame costs 0.2 ms back to back and 0.5 to 0.7 ms paced. Not tested: a
physical iPhone, whose clock behaviour may differ. Screenshots: `platforms/ios/out/vello-baby.png`,
`vello-weather.png` and `vello-mascot.png`.

## Android

- Device: Android 14 (API 34) arm64 emulator, 720 × 1280.
- Baby: about 3.7 ms per frame (3.2 to 5.0 sampled). Weather widget: about 10.7 ms. Both at 720 × 1232,
  including advancing, rasterizing and copying into the bitmap.
- 19 JVM unit tests pass (buffer bounds, colour order, touch mapping, thread ownership, cancel policy).
- Checked by hand on the emulator: touch-follow, mood buttons, live text, pause.
- Checked only by unit test or by reading the code: a cancelled touch end to end, launching with
  animations disabled in system settings, and a minified release build.
- Not tested: a physical Android device; a document with bones (spec revision 0.3.0).

Screenshots: `platforms/android/out/final-*.png`.

With C ABI revision 4 (this revision): on an Android 14 arm64 emulator with two virtual cores the baby
averaged 5.70 ms per frame over 180 frames at 720 × 1232 (an earlier sample measured 5.39 ms). These runs
were taken while the host machine was busy, so the difference from the earlier figure does not isolate the
effect of the change. 27 JVM unit tests and the on-device string test pass. A toggle at rest received zero
frame callbacks and rendered zero frames over five seconds in each state, and woke and switched on a tap. A
text demo showed a new title set through `setString`. Screenshots: `platforms/android/out/abi4-*.png`.

With the vello_cpu renderer (this release): on an Android 14 (API 34) arm64 emulator at 720 × 1280 with two
virtual cores and 2 GB, running headless with software GL on an Apple M5 Pro host, with the two renderers' demo APKs interleaved in one
session (four runs each, 180 frames after ten warm-up frames), the frame (advance, raster and bitmap copy)
at 720 × 1232 averaged:

| Document | tiny-skia | vello_cpu (p95) |
|---|---:|---:|
| Baby | 3.06 ms | 1.27 ms (1.64) |
| Weather widget | 5.97 ms | 1.63 ms (2.55) |
| Mascot page | 7.83 ms | 1.56 ms (2.15) |

These are from the second of two passes. The first pass, straight after the emulator booted, was slower
and noisier for both renderers (vello 1.8 to 1.9 ms; its first launch up to 3.2 ms). Absolute times depend
on the host and emulator setup: an earlier vello build measured 2.6 to 3.0 ms on a busier M4 Max host and
reads the same as this one on this setup, so compare renderers within one session. The 27 JVM unit tests
pass, and the on-device string test passes on the emulator against the vello library. Not tested: a
physical Android device. Screenshots: `platforms/android/out/vello-baby.png`, `vello-weather.png` and
`vello-mascot.png`.

## Studio

Studio was reviewed against a list of ten defects found in its first version; all ten are fixed. The
scenario panel was exercised with the baby's tour script and with a script that fails on purpose.
Screenshots: `studio/out/`.

## Landing page

`pnpm build:site` builds the landing page, the gallery (`showcase.html`), Studio and the baby page for
GitHub Pages. Before its first animation runs, the landing page makes 10 requests: the HTML, one
stylesheet, four scripts, Kibo's document, an 8 kB still of Kibo that shows until the player draws, and
the two stills of the phone recordings. HTML, CSS and JavaScript together are 65 kB with Brotli
compression. The chunk that holds the player is 44 kB of that: the site bundles the player from source
together with code its pages share, so it is a little larger than the standalone 40 kB file. Kibo's
document adds 7.5 kB. Every other animation on the
page is fetched and created only when its card comes within 600 px of the viewport, and paused when it
scrolls away.

`test/e2e/site.spec.ts` checks the built page in Chromium on every run: the weight above (it fails over
80 kB), the page at 390 px (every visible control at least 44 px tall, no sideways scroll, the comparison
as stacked cards), a touch screen, JavaScript switched off, a document that fails to load, keyboard use
of the small controls, and the lamp's test script running on the page. Safari's engine was checked once
by hand with `site/tools/webkit-shots.mjs` at 390 and 1280 px (same headline wraps as Chromium, no
overflow, no console errors); it is not part of the automated run, and no real iPhone has opened the page.

## Clean checkout

On Linux, starting from a copy of the repository with no `node_modules`, `dist` or `target`: install,
run the tests, build the WebAssembly core and run the conformance cases through it, run the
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
