# Runtime cost benchmarks

Run from the repository root with the locked dependencies (`pnpm install --frozen-lockfile`). Commands produce JSON lines. Use a release build, record CPU, OS and toolchain versions, and keep competing jobs off the measured hardware. Compare a change with the same fixture, resolution, renderer and workload.

| Command | Measurement |
|---|---|
| `pnpm bench` | Node 22.23.3 TypeScript engine, player parser, Node Canvas2D, sampled V8 allocations, GC, retained heap and CPU samples. Each fixture gets a fresh process. Append a case name to run one. |
| `cargo run --locked --release -p wisp-raster --example runtime_cost` | Native startup, advance, cached renderer, JSON encode, RGBA copy, allocator windows and raster stages. Append `-- weather` for one case. |
| `python3 bench/core-phases.py` | Nested exclusive Rust clocks in a temporary release build. Private-stage probes are source-sensitive and fail on changed markers. |
| `pnpm wasm && node --import tsx bench/wasm.mjs` | Raw WASM advance, wire export, host decode, consumer adapter and scalar calls. |
| `pnpm build:runtime && node bench/bundle.mjs` | Exact release sizes, module contributions from a comparable minified build, and text-module size sensitivity. |
| `node bench/page.mjs` | Actual release player in headless Chromium. Requires the runtime build and a Playwright browser (`pnpm exec playwright install chromium` or set `CHROMIUM_PATH` to a compatible Chromium). |
| `node --import tsx bench/scene.mjs` | Value equality of consecutive full display lists and per-ID operations against the first warm frame. |

All workloads use seed 1. Native and Node fixed steps are 1/60 s. Baby and Weather use 843 × 1185 and 873 × 1144 contain-fit surfaces. Mochi and Toggle use their 720 × 480 and 160 × 96 artboards. Clear uses Weather defaults. Rain sets `condition=2`. Moving Toggle reverses the `on` input every 12 frames during its 0.26 s crossfade. The page mounts 80 × 48 CSS-pixel canvases at DPR 1 and measures 120 real refreshes after warmup. Callback time excludes compositor and presentation.

Native timing uses 60 warmup + 120 measured frames. Allocations and stage clocks use a second replay from the same initial state. Allocation counts include reallocations at their new requested size. Instance bytes exclude the parsed document, pixmap, pixel snapshot and renderer caches. `warmupNetBytes` includes engine growth and renderer caches. For isolated process peak RSS on Linux use `/usr/bin/time -f '%M KiB' target/release/examples/runtime_cost weather` after the release build. Library file sizes follow from `cargo build --locked --release -p wisp-ffi` and `wc -c target/release/libwisp_ffi.{a,so} target/release/deps/libwisp_{core,raster}-*.rlib dist/core-wasm/*`. Use a clean target directory for a unique set of archives.

Node separates Canvas2D command submission from one synchronous 1 × 1 readback. This exposes deferred work on the Node backend. CPU stage estimates use exclusive V8 sample counts; allocation bytes are a statistical estimate with a 32 KiB sampling interval and include collected objects. Full-frame V8 samples include the readback. Native canvas memory is outside the V8 heap. GC durations come from a separate unprofiled window; a window can contain zero collections. Retained JS heap uses 48 live instances sharing one parsed document. Startup samples exclude file I/O. Font cold decode is the first decode in the child process.

### Host probes

- On an owned, booted arm64 iOS Simulator with a **real** simulator slice at `platforms/ios/WispKit/Wisp.xcframework`, run `python3 bench/ios-probe.py "$SIMULATOR_UDID"`. The script compiles a temporary copy of WispView with stage timestamps. It runs the production frame method on a detached view, observes the submitted layer image, and discards 10 of 190 frames per case. Controls change only the in-memory document. This measures submission on a simulator and excludes asynchronous screen presentation.
- For desktop JNA install the desktop JNA 5.14.0 JAR and a JDK 17+. Run `java --class-path "$JNA_JAR" bench/JnaBench.java "$PWD/target/release/libwisp_ffi.so"`. This uses the release C ABI. Android ART, bitmap copying and GPU upload require Android instrumentation.

### CPU sampling on Linux

With gperftools (`libprofiler.so.0` and `google-pprof`), run this from the root. The 600-frame mode performs one parse/create, then only advance, cached drawing and event draining. There is no profiling allocator window, list serialization or pixel copy in the loop. Compare function **cumulative** percentages within the same profile; nested functions overlap.

```sh
CARGO_PROFILE_RELEASE_DEBUG=1 RUSTFLAGS='-C force-frame-pointers=yes' \
  cargo build --release --locked -p wisp-raster --example runtime_cost
for scene in baby weather; do
  CPUPROFILE="$scene.prof" CPUPROFILE_FREQUENCY=500 LD_PRELOAD=libprofiler.so.0 \
    target/release/examples/runtime_cost --draw-loop "$scene"
  google-pprof --text --nodecount=45 target/release/examples/runtime_cost "$scene.prof"
done
```

### Native renderer: vello_cpu against the tiny-skia reference

`wisp-ffi` renders with `wisp-vello` (vello_cpu) by default and with `wisp-raster` (tiny-skia) under `--no-default-features --features renderer-tiny-skia`. `runtime_cost` above times the tiny-skia path.

| Command | Measurement |
|---|---|
| `cargo run --release -p wisp-vello --example spike -- integration` | Before/after frame time: tiny-skia with its caches against single-threaded vello for Baby, Mochi, Weather clear and rain, mascot-everywhere and Toggle at 600 × 600 and 843 × 1185. 60 warmup + 300 measured frames per run, renderers in ABBA order. JSON lines. `-- speed all` adds uncached tiny-skia and 2 and 4 vello threads; add `--features multithreading` to enable the threads. |
| `cargo run --release -p wisp-vello --example spike -- fidelity [dir]` | Share of pixels within 2/255 and 8/255 of tiny-skia for every scene in `bench/vello_harness.rs`, with side-by-side PNGs of the worst block. |
| `cargo run --release -p wisp-vello --example coverage -- [dir]` | One synthetic document per display-list feature (all blend modes, shadows, clips, gradients, strokes), three renderer configurations. |
| `node bench/vello-fuzz-corpus.mjs 2500 > corpus.jsonl` then `cargo run --release -p wisp-vello --example fuzz_docs -- corpus.jsonl [dir]` | Documents from the differential fuzzer (`test/fuzz/gen.ts`) replayed through their drive scripts; both renderers at every fifth step. Reports panics and frames below the fidelity floors. |
| `bash bench/vello-integration-libs.sh` | Stripped `wisp-ffi` sizes for the host, iOS device and simulator and both Android ABIs with each renderer. It stages the four default mobile libraries with SHA-256 sums in `out/libs/` and checks that their exports match `platforms/wisp.h`. Needs macOS with Xcode, the Android NDK (`ANDROID_NDK_HOME`) and `rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android x86_64-linux-android`. `RUST_TOOLCHAIN_BIN` puts a toolchain's `bin` first on `PATH`; `WISP_BUILD_WRAPPER` prefixes each cargo build with a command (unset, empty or `off` runs it directly). |
| `cargo test --release -p wisp-vello --test shadow_cache -- --nocapture` | The shadow cache against uncached rendering, byte for byte: every harness scene's full drive script with resizes in the middle, and a shadow whose inputs change one at a time. Prints the frame count and cache hits. The corpus replay above also compares a third, uncached vello renderer and reports `shadow-cache-mismatches`. |
| `bench/ffi_frame_bench.c` (build and run lines at its top) | One `WispView.advanceFrame` through the C ABI, part by part: `wisp_advance`, `wisp_render_rgba` into a reused buffer, and the per-frame snapshot copy, on the host or in the iOS Simulator (`xcrun simctl spawn`). Separates renderer time from the wrapper's other per-frame work. |
| `cargo test -p wisp-vello --test allocations -- --nocapture` | Allocations per steady-state frame of `VelloRenderer::draw_rgba` (a counting global allocator; each scene's script played once, then replayed and counted) for every harness scene at 843 × 1185 and 600 × 600. Fails when a frame allocates more than vello_cpu 0.4 itself does per render and per gradient fill; prints count and bytes per frame. |
| `cargo run --release --manifest-path bench/vello-gpu/Cargo.toml -- speed` | vello_gpu on Metal (macOS): device and first-frame cost, warm frame time with and without readback. `-- fidelity [dir]` compares it with tiny-skia. It has its own workspace because wgpu needs a newer wasm-bindgen than `wisp-wasm` pins. |

Mean frame time at phone size against `main` at 271e5fe (tiny-skia with its frame-prefix cache), from `spike -- integration` summarised with `python3 bench/vello_speed_table.py`. vello is single-threaded with emulated shadows kept between frames. Apple M5 Pro (macOS) and AMD EPYC with AVX2/AVX-512 (4 vCPU Linux), release builds, no other heavy jobs; 600 × 600 and p95 are in the integration report.

| Scene (843 × 1185) | M5 Pro tiny-skia | M5 Pro vello | AMD EPYC tiny-skia | AMD EPYC vello |
|---|---:|---:|---:|---:|
| baby | 4.06 ms | 0.92 ms | 5.06 ms | 1.59 ms |
| mochi | 4.84 ms | 0.38 ms | 4.49 ms | 0.58 ms |
| weather-clear | 5.08 ms | 0.77 ms | 5.38 ms | 1.43 ms |
| weather-rain | 9.81 ms | 0.93 ms | 12.74 ms | 1.94 ms |
| weather-snow-night | 12.40 ms | 1.15 ms | 14.99 ms | 2.53 ms |
| weather-storm | 9.29 ms | 1.17 ms | 12.39 ms | 2.42 ms |
| mascot-everywhere | 9.50 ms | 0.84 ms | 14.00 ms | 1.64 ms |
| toggle | 1.18 ms | 0.19 ms | 1.13 ms | 0.28 ms |

These are back-to-back frame times. A display link runs one frame per period and idles in between, and
then a burst of about a millisecond runs slower. `ffi_frame_bench.c` in the iPhone 18 Pro Simulator (iOS
27.2) on an M5 Pro gives 0.85 to 0.90 ms of vello raster for baby, weather and mascot-everywhere back to
back, 2.4 to 2.5 ms with `PACE_MS=8.333` (each frame waits for the next 120 Hz period), and 3.2 to 3.3 ms at 60 Hz.
tiny-skia's baby goes from 2.8 to 3.7 and 4.8 ms. That bench drives a lighter input script than `vello_harness.rs` (no forced states), so its times are lower than the table's. The demo apps' in-app figures are in
[docs/VERIFICATION.md](../docs/VERIFICATION.md#ios).
