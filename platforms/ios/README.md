# Wisp on iOS

WispKit supports iOS 15 and later and requires a Swift 6.1 or newer toolchain. It owns a native Wisp instance and fits its rendered frames into a UIKit view.

## Add Wisp to your app

1. From this directory, run `RUSTUP_TOOLCHAIN=1.93.0 scripts/build-xcframework.sh real`. The real build requires Xcode and the Rust targets `aarch64-apple-ios` and `aarch64-apple-ios-sim`. See the [iOS quick start](../../README.md#ios--wispkit) for the toolchain setup. For the standalone pipeline demo, run `scripts/build-stub.sh`.
2. In Xcode, add the local `WispKit` Swift package and link its `WispKit` product to your app target. Add your `.wisp.json` document to the target's bundle resources.
3. Create a player on the main actor and retain it for the life of the scene. Use `WispPlayerView` in SwiftUI or add the same `WispView` to a UIKit hierarchy.

```swift
import SwiftUI
import WispKit

@MainActor
struct BabyScreen: View {
    @State private var player: WispView?
    @State private var message: String?

    var body: some View {
        VStack {
            if let player {
                WispPlayerView(player: player)
                    .frame(height: 360)
                Button("Cry") { player.fire("cry") }
                Button("Play") { player.play() }
            } else if let message {
                Text(message)
            } else {
                ProgressView()
            }
        }
        .task {
            guard player == nil else { return }
            do {
                player = try WispView(resource: "baby.wisp.json")
            } catch {
                message = error.localizedDescription
            }
        }
    }
}
```

Use `WispView(json:)` for a string, `WispView(url:)` for a local file or `try await WispView.load(from:)` for HTTP(S). On validation failure, `WispError.invalidDocument` carries decoded diagnostic severity, code, JSON Pointer, message, optional hint and the original diagnostic JSON. `WispError.incompatibleNativeLibrary` reports the expected and actual ABI revisions on a mismatch. The stub validates its version marker. The real library validates authored documents.

A touch release keeps the last position present. Cancellation clears the press and preserves the pointer's position, velocity and presence, with no click. Backgrounding clears pointer presence. The view suspends its display link offscreen or inactive, follows Reduce Motion, and pauses link callbacks when `isSettled` becomes true. Touches, accepted triggers, changed inputs, `play()` and foregrounding restart callbacks when playback is allowed. A size or scale change redraws at the new size. `pause()` freezes time while preserving queued inputs.

The wrapper requires C ABI revision 4. `fire(_:)`, `setNumber(_:_:)`, `setBool(_:_:)` and `setString(_:_:)` report whether the engine accepted the input name and type. `framesRendered` counts successful frame submissions and `frameCallbacksReceived` counts display-link callbacks for the lifetime of the view.

### Read state and events

Read `player.states` for the current state per layer. Set `onStatesChange` and `onEvents` for main-actor callbacks, or consume an independent stream:

```swift
let events = player.events()
let listener = Task {
    for await event in events {
        print(event.type, event.payload)
    }
}
// Cancel listener when the screen no longer needs events.
```

Streams receive future events in order, with the newest 64 unread events retained by default. Pass a buffering policy to change that. Cancel your consuming task to unsubscribe. Releasing the player finishes its streams. The callback sees the same events even when one or more streams subscribe.

## Demo and tests

Run `scripts/run-on-simulator.sh --build-only` to compile for the generic Simulator destination and print the built app path. To install and launch on a simulator you own, run `scripts/run-on-simulator.sh <owned-booted-simulator-UDID>`. The demo bundles Baby, Weather, Mascot (the four-card mascot page), Toggle and Text, plus Onboarding, Recap and Kibo (the mascot alone), which open by name. Launch it with `-document <name>` (a picker title, such as `Mascot`) to open that document first, and with `-paused YES` to hold its first frame. `-showcase YES -document Onboarding` shows one document alone, edge to edge under the status bar and home indicator, with no controls: it covers the screen when that crops at most 4% of the artboard, and otherwise contains it on the artboard's background colour. Toggle can measure callbacks over five seconds at rest. Text changes its artboard title through `setString`. The Text fixture embeds a subset of the [test font](../../test/fixtures/fonts/README.md) under the SIL Open Font License.

```sh
scripts/build-stub.sh
cd WispKit
xcodebuild -scheme WispKit \
  -destination 'platform=iOS Simulator,id=<owned-booted-simulator-UDID>' \
  -parallel-testing-enabled NO -derivedDataPath ../.build/kit-tests test
```

Switch the installed library with `RUSTUP_TOOLCHAIN=1.93.0 scripts/build-xcframework.sh real` and rebuild the app. Run the same XCTest command against the real library. If you already have the device and simulator archives under a Cargo target directory, package them with `scripts/build-xcframework.sh real --prebuilt ../../target/apple`. The stub has an arm64 device slice and arm64/x86_64 simulator slices. The real package has arm64 for device and simulator. The script checks the public ABI symbols in each slice before installing it at `WispKit/Wisp.xcframework`. The real library renders with vello_cpu, the crate's default. Set `WISP_RENDERER=tiny-skia` to build the tiny-skia reference renderer instead; `wisp-build-kind` in the installed XCFramework records which one it holds. On a shared machine, set `WISP_BUILD_WRAPPER` to a command prefix (such as a job queue's run command) and `build-xcframework.sh` and `run-on-simulator.sh` run their builds through it; unset or `off`, they build directly.

The demo's timing line gives the mean and 95th percentile of 180 frames after a 10-frame warm-up, and prints the same line to the console. It measures main-thread advance, raster, immutable frame copy and layer submission at the listed raster size. Display and compositor latency are outside that interval. With the vello_cpu renderer on an iPhone 18 Pro Simulator (iOS 27.2), it reads about 3.5 ms for Baby, Weather and Mascot (p95 about 4.7 ms); the tiny-skia reference reads 4.5, 5.3 and 11.3 ms in the same session. In that loop each frame's raster is a short burst that runs well below the speed of a back-to-back benchmark (about 0.9 ms), so read the timing line, not raster throughput, as frame cost. [How it was measured](../../docs/VERIFICATION.md#ios)
