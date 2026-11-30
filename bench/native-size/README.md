# Native runtime size

The benchmark builds the same empty Compose or SwiftUI app three ways: empty, with one Wisp view, and with one Rive view. Each runtime's cost is the difference from its platform's empty app. The builds contain zero animation assets. WispKit requires a document, so its SwiftUI screen supplies an inline artboard with zero nodes. Rive includes text shaping, audio, layout, scripting and a GPU renderer. Wisp has a smaller feature set.

## Run

From the repository root, with the JDK in `JAVA_HOME`, the Android SDK in `ANDROID_SDK_ROOT`, and `rustup`, XcodeGen and Python 3.9+ on PATH:

```sh
rustup toolchain install 1.99.0 1.93.0 --profile minimal
env -u IOS_SIZE_TEAM -u IOS_SIZE_PROFILE bash bench/native-size/run.sh
```

The command builds Android, then iOS, using this checkout's default Wisp renderer. It prints byte counts, the Wisp source commit and a source hash. The artifacts, logs and table are under `out/native-size/run.*/`. The harness fetches and checks Gradle 8.13. Use `NATIVE_SIZE_GRADLE_HOME` to reuse a dependency cache.

| Tested toolchain | Versions |
|---|---|
| Android | JDK 17.0.21.1, Gradle 8.13, AGP 8.13.2, Kotlin 2.2.21, SDK 36, Build Tools 35.0.0, NDK 28.2.13676358, Command-line Tools 22.0, Rust 1.99.0, cargo-ndk 4.1.2, Rive 11.17.0 |
| iOS | Xcode 27.2 (27B52), XcodeGen 2.47.0, Rust 1.93.0, RiveRuntime 6.31.0 |

## Read the results

- **Android** builds release APKs for arm64-v8a only, with minSdk 24, targetSdk 36, R8, resource shrinking and a disposable debug key. Download is the `apkanalyzer apk download-size` estimate. Installed is the sum of uncompressed APK file entries, before on-device extraction, cache or filesystem overhead. The table also prints actual APK bytes, DEX bytes and each uncompressed native library. [Android APK Analyzer](https://developer.android.com/tools/apkanalyzer)
- **iOS** uses unsigned Release archives for arm64 iPhones, built with `CODE_SIGNING_ALLOWED=NO`. Download is the `zip -9` size of the `.app` and installed is its logical file size. Apple's App Thinning uses a signed export and may report different values. We used the unsigned method for all three apps after Xcode rejected the available Xcode-managed wildcard profile for manual signing. No physical phone was used on either platform. [Apple App Thinning](https://developer.apple.com/documentation/xcode/reducing-your-app-s-size)
- Rive's reference values are 2.40 MB download and 7.03 MB installed on Android arm64 and about 1.67 MB download and 4.66 MB installed on universal iOS. Rive's older Android measurement excludes Luau, which ships in the current Android package. The older iOS figures come from App Thinning. [Rive's runtime size notes](https://rive.app/docs/runtimes/runtime-sizes)
