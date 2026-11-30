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
