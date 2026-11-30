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

Requirements: `minSdk 24`, the document's `artboard` is fitted into the view (`contain` by default), and
the engine ships for `arm64-v8a` and `x86_64`.

## Adding it to an app

1. Copy `wisp-android/` (and `wisp-android-compose/` if you use Compose) into your project, or publish
   them to your local Maven repository.
2. Add `implementation(project(":wisp-android"))`.
3. Put `libwisp_ffi.so` for each ABI in `wisp-android/src/main/jniLibs/<abi>/` — produced by
   `scripts/use-core.sh` (real core) or `scripts/build-stub.sh` (stand-in).
4. Put your document in `src/main/assets/` and call `loadAsset`.
5. Wire your controls to `fire`, `setNumber`, `setBool`; read `states()` for a debug line.

## Building this platform pack

```sh
cd platforms/android
. scripts/env.sh                 # macOS: SDK/NDK from Android Studio; Linux: /opt (scripts/setup-box.sh)

bash scripts/use-core.sh         # cargo ndk → wisp-android/src/main/jniLibs/{arm64-v8a,x86_64}
./gradlew :demo:assembleDebug    # or: baton run --lane build --mem 4G -- ./gradlew --no-daemon :demo:assembleDebug
bash scripts/build.sh            # copies the APK to out/wisp-demo-debug.apk
```

On macOS the toolchain is `/opt/homebrew/share/android-commandlinetools` with the NDK under
`ndk/`; on the Linux box `scripts/setup-box.sh` installs SDK, build-tools, NDK and Gradle **on the root
disk** (`/opt`), so the shared 20 GiB `/data` stays free.

`scripts/use-core.sh` expects the FFI crate at `crates/wisp-ffi` (override with `WISP_FFI_CRATE`)
and installs `cargo-ndk` plus the two Android Rust targets on first run.

The `stub/` directory is a complete C implementation of the same ABI that draws a background, a disc
following the pointer and a sweeping time bar. It exists to prove the pipeline
(`.so` → JNA → buffer → `Bitmap` → screen → touch → engine) independently of the core; the demo does not
use it once the real `.so` is in `jniLibs/`.

## Demo

`demo/` is one activity: a full-screen `WispView` playing `assets/baby.wisp.json`, one button per mood
trigger (`cry`, `love`, `no`, `flail`, `laugh`, `surprise`, `calm`) and a status line with the current
layer states plus the mean frame time of advance + render + blit. Tap the status line to pause/resume.

Measured on an Android 14 emulator (arm64, 720×1280): the baby averages about **3.7 ms** per frame and the
weather widget about **10.7 ms** at 720×1232 (advance + CPU raster + bitmap blit). Screenshots are in `out/`;
method and coverage are in [docs/VERIFICATION.md](../../docs/VERIFICATION.md#android). No physical device was tested.

## Platform notes

- **Touch**: a touch that ends — including `ACTION_CANCEL`, which means the system stole the gesture — is
  `wisp_pointer_up`, never a leave (SPEC errata 0.1.4 §9). The view sends `wisp_pointer_leave` only when
  the app leaves the foreground or the view detaches.
- **Threading**: an instance is single-threaded; all engine calls happen on the UI thread.
- **Pixels**: `wisp_render_rgba` writes premultiplied RGBA, which is exactly `Bitmap.Config.ARGB_8888`'s
  memory layout, so `copyPixelsFromBuffer` needs no conversion. The stride is always `width * 4`.
- **Lifecycle**: the native instance is destroyed on detach; the frame loop stops on background,
  screen-off, low-power visibility and reduced-motion settings.
