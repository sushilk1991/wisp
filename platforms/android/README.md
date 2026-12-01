# Wisp on Android

Play a Wisp document natively: the Rust core (`platforms/wisp.h`) does the simulation and rasterizes
the frame; a plain `View` blits it. No JNI glue, no WebView, no JavaScript engine.

```kotlin
val view = WispView(this)
view.loadAsset("baby.wisp.json")   // or loadRawResource(R.raw.baby) / loadDocument(json)
view.fire("cry")                   // triggers from the document
view.setNumber("energy", 0.8)      // inputs
view.states()                      // {"mood"="cry", "breath"="breathing", ...}
```

In Compose:

```kotlin
Wisp(asset = "baby.wisp.json", modifier = Modifier.fillMaxSize())
```

## What you get

| Piece | Module | Notes |
|---|---|---|
| `WispView` | `wisp-android` | `Choreographer` loop: `advance(dt)` → `render_rgba` → `Bitmap` → draw. Touch maps through `wisp_view_to_artboard`. `play()`/`pause()`, event and state listeners, auto-pause on detach / background / screen-off, starts paused when the system's "remove animations" setting is on, raster capped at 1.5 MP. |
| `Wisp` composable | `wisp-android-compose` | thin lifecycle-aware wrapper around the same view |
| `Wisp` / `WispEvent` / `WispException` | `wisp-android` | JNA binding to the C ABI ([`platforms/wisp.h`](../wisp.h)) plus a small typed API |

Requirements: `minSdk 24` and C ABI revision 4 for `arm64-v8a` and `x86_64`. The view fits the
document's artboard with `contain` by default.

## Adding it to an app

1. Copy `wisp-android/` (and `wisp-android-compose/` if you use Compose) into your project, or publish
   them to your local Maven repository.
2. Add `implementation(project(":wisp-android"))`.
3. Put `libwisp_ffi.so` for each ABI in `wisp-android/src/main/jniLibs/<abi>/` — produced by
   `scripts/use-core.sh` (real core) or `scripts/build-stub.sh` (stand-in).
4. Put your document in `src/main/assets/` and call `loadAsset`.
5. Wire controls to `fire`, `setNumber`, `setBool` and `setString`. Read `states()` for layer state.

## Building this platform pack

```sh
cd platforms/android
. scripts/env.sh                 # macOS: SDK/NDK from Android Studio; Linux: /opt (scripts/setup-box.sh)

bash scripts/use-core.sh         # cargo ndk → wisp-android/src/main/jniLibs/{arm64-v8a,x86_64}
./gradlew :demo:assembleDebug    # on a shared machine: ./gradlew --no-daemon :demo:assembleDebug through your job queue
bash scripts/build.sh            # copies the APK to out/wisp-demo-debug.apk
```

On macOS the toolchain is `/opt/homebrew/share/android-commandlinetools` with the NDK under
`ndk/`; on the Linux box `scripts/setup-box.sh` installs SDK, build-tools, NDK and Gradle **on the root
disk** (`/opt`), so the shared 20 GiB `/data` stays free.

`scripts/use-core.sh` expects the FFI crate at `crates/wisp-ffi` (override with `WISP_FFI_CRATE`)
and installs `cargo-ndk` plus the two Android Rust targets on first run. The library renders with
vello_cpu, the crate's default; set `WISP_RENDERER=tiny-skia` to build the tiny-skia reference renderer
instead. Use
`scripts/use-core.sh --prebuilt <cargo-ndk-output-directory>` to package already-built libraries.

The `stub/` directory is a complete C implementation of the same ABI that draws a background, a disc
following the pointer and a sweeping time bar. It exists to prove the pipeline
(`.so` → JNA → buffer → `Bitmap` → screen → touch → engine) independently of the core; the demo does not
use it once the real `.so` is in `jniLibs/`.

## Demo

`demo/` plays Baby, Weather, Mascot (the four-card mascot page), Toggle and Text in a full-screen
`WispView`. Toggle can measure callbacks over five seconds at rest. Text changes the artboard title
through `setString`. The status line shows states and the mean and 95th percentile of 180 timed frames
after 10 warm-up frames; the same line is logged under the `WispDemo` tag. Tap it to pause or resume.
For timing runs, `adb shell am start -S -n ai.wisp.demo/.MainActivity --es document mascot` opens a
document directly (`baby`, `weather`, `mascot`, `toggle`, `text`, `onboarding`, `recap`, `kibo`), and
`--ez paused true` holds its first frame. `--ez showcase true --es document onboarding` shows one document
alone, edge to edge under the visible system bars, with no controls: it covers the screen when that crops at
most 4% of the artboard, and otherwise contains it on the artboard's background colour.

With the vello_cpu renderer, the demo measured **1.27 ms/frame** for Baby, **1.63 ms/frame** for Weather
and **1.56 ms/frame** for Mascot at 720×1232 on an Android 14 arm64 emulator with two cores. The tiny-skia
reference measured 3.06, 5.97 and 7.83 ms in the same session. These figures cover advance, CPU raster and
bitmap copy. Both settled Toggle states recorded zero frame callbacks in five seconds.
[Screenshots](../../docs/PLATFORMS.md#android) · [How it was measured](../../docs/VERIFICATION.md#android)

## Platform notes

- **Touch**. A regular release sends `wisp_pointer_up` and keeps the last position present.
  `ACTION_CANCEL` clears the press with `wisp_pointer_cancel`. Backgrounding, detaching and hover exit
  send `wisp_pointer_leave`.
- **Threading**: an instance is single-threaded; all engine calls happen on the UI thread.
- **Pixels**: `wisp_render_rgba` writes premultiplied RGBA, which is exactly `Bitmap.Config.ARGB_8888`'s
  memory layout, so `copyPixelsFromBuffer` needs no conversion. The stride is always `width * 4`.
- **Lifecycle**. `isSettled` reports whether the engine is at rest. The view stops requesting callbacks
  when a rendered frame settles. Touches,
  accepted triggers, changed inputs, `play()` and foregrounding resume callbacks when playback is
  requested. Size and scale changes redraw. Call `onAppBackgrounded()` and `onAppForegrounded()` from
  the host lifecycle. Call `release()` to destroy the native instance.
- **Counters**. `framesRendered` counts successful submissions and `frameCallbacksReceived` counts
  Choreographer callbacks for the lifetime of the view.
