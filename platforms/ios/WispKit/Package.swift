// swift-tools-version: 6.1
import PackageDescription

let package = Package(
    name: "WispKit",
    platforms: [.iOS(.v15)],
    products: [.library(name: "WispKit", targets: ["WispKit"])],
    targets: [
        .binaryTarget(name: "Wisp", path: "Wisp.xcframework"),
        .target(name: "WispKit", dependencies: ["Wisp"]),
        .testTarget(name: "WispKitTests", dependencies: ["WispKit"])
    ],
    swiftLanguageModes: [.v5]
)
