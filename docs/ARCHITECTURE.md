# Architecture

Wisp keeps scene data in one versioned JSON document. Named nodes define vector artwork in artboard coordinates. Poses map property paths to values, clips animate those paths, layers select and blend states, and listeners translate pointer hits into actions. Bindings read inputs and scene properties to produce procedural motion. [Document contract](SPEC.md#1-design-rules) · [TypeScript types](../src/core/types.ts)

## From input to pixels

1. **Validate and create.** The engine parses the document and reports diagnostics with a code and JSON Pointer. Each instance owns its elapsed time, state machine, inputs and seeded random streams.
2. **Advance.** The host supplies elapsed time and artboard-space pointer input. The engine dispatches queued pointer events, evaluates transitions, composes layer output and evaluates bindings. Springs and emitters integrate in fixed 1/120-second substeps. The CLI drives the engine at 60 Hz. A document, seed and identical sequence of steps and inputs define a repeatable run. [State machine](SPEC.md#5-state-machine) · [Stepping](SPEC.md#7-bindings-and-stepping)
3. **Emit.** The engine computes world transforms and exposes layer states, events and a display list. That list carries ordered paths, transforms and paint, plus clip and group operations. The renderer draws those operations at a size and fit chosen by the host. [Display-list contract](SPEC.md#8-display-list)

## Implementation boundaries

| Layer | Responsibility |
| --- | --- |
| Engine | TypeScript is the reference for the web player and authoring CLI. Rust implements the same document and engine contract for native hosts and the WASM adapter. [TypeScript](../src/core) · [Rust](../crates/wisp-core) |
| Renderer | Canvas 2D consumes display lists in the browser and in Node through `@napi-rs/canvas`. The Rust CPU renderer uses tiny-skia and can write premultiplied RGBA to a host-provided buffer. [Canvas renderer](../src/canvas) · [Rust renderer](../crates/wisp-raster) |
| Host | Players own scheduling, fit, pointer mapping and lifecycle. WispKit and wisp-android call the Rust engine and rasterizer through C ABI revision 3 (22 symbols). The WASM adapter exposes the Rust engine as a TypeScript `CoreApi`. [C ABI](../platforms/wisp.h) · [Platform API](PLATFORMS.md) |
| Authoring | CLI and MCP expose validation, simulation and frame inspection. Studio adds local preview and inspection while an editor writes the source document. [CLI](SPEC.md#10-cli) · [MCP](MCP.md) · [Studio](../studio) |

## What the checks prove

The shared conformance suite exercises decoding, engine state, event order and display-list behavior through the same public API. TypeScript and Rust/WASM each pass 307/307 cases. Replaying every example's simulation script through both engines matched 45,619/45,619 display lists at 1e-9 tolerance. The largest numeric delta was 4.1e-12. [Conformance fixtures](../test/conformance) · [Frame parity runner](../src/core-wasm/parity.ts) · [Final freeze verification](VERIFICATION.md#engines)

Renderer comparisons measure antialiasing and compositing. Simulator and emulator captures demonstrate playback, touch and controls at the tested view sizes. Physical devices are untested. [Platform results](PLATFORMS.md) · [iOS playback results](VERIFICATION.md#ios)
