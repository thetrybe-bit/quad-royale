// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "QuadRoyaleMac",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(
            name: "QuadRoyaleMac",
            targets: ["QuadRoyaleMac"]
        )
    ],
    dependencies: [],
    targets: [
        .executableTarget(
            name: "QuadRoyaleMac",
            dependencies: [],
            path: "Sources/QuadRoyaleMac"
        )
    ]
)
