# Wisp on iOS

WispKit supports iOS 15 and later and requires a Swift 6.1 or newer toolchain. It owns a native Wisp instance and fits its rendered frames into a UIKit view.

## Add Wisp to your app

1. From this directory, run `RUSTUP_TOOLCHAIN=1.93.0 scripts/build-xcframework.sh real`. The real build requires Xcode, Baton and the Rust targets `aarch64-apple-ios` and `aarch64-apple-ios-sim`. See the [iOS quick start](../../README.md#ios--wispkit) for the toolchain setup. For the standalone pipeline demo, run `scripts/build-stub.sh`.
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

A touch release keeps the last position present. Cancellation clears the press and preserves the pointer's position, velocity and presence, with no click. Backgrounding clears pointer presence. The view suspends its display link while offscreen or inactive, and follows changes to Reduce Motion while it is mounted. `play()` requests playback when those conditions allow it, and `pause()` freezes time while preserving queued inputs. `fire(_:)`, `setNumber(_:_:)` and `setBool(_:_:)` report whether the engine accepted the input name and type.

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

Run `scripts/run-on-simulator.sh --build-only` to compile for the generic Simulator destination and print the built app path. To install and launch on a simulator you own, run `scripts/run-on-simulator.sh <owned-booted-simulator-UDID>`. The demo bundles Baby and Weather at build time. Baby falls back to the cookbook eyes when its source is absent. Weather's temperature slider drives the live text on the artboard.

```sh
scripts/build-stub.sh
cd WispKit
baton run --lane build -- xcodebuild -scheme WispKit \
  -destination 'platform=iOS Simulator,id=<owned-booted-simulator-UDID>' \
  -parallel-testing-enabled NO -derivedDataPath ../.build/kit-tests test
```

Switch the installed library with `RUSTUP_TOOLCHAIN=1.93.0 scripts/build-xcframework.sh real` and rebuild the app. Run the same XCTest command against the real library. If you already have the device and simulator archives under a Cargo target directory, package them with `scripts/build-xcframework.sh real --prebuilt ../../target/apple`. The stub has an arm64 device slice and arm64/x86_64 simulator slices. The real package has arm64 for device and simulator. The script checks the public ABI symbols in each slice before installing it at `WispKit/Wisp.xcframework`.

The demo's timing line averages 180 frames after a 10-frame warm-up. It measures main-thread advance, raster, immutable frame copy and layer submission at the listed raster size. Display and compositor latency are outside that interval.
