// swift-tools-version: 6.2
import PackageDescription

/// Logika aplikacji Agents Project w modułach. Zależności tylko w dół listy:
/// APCore ← APDesign, APSecurity ← APNetworking ← APSession ← APSync, APPush ← APFeatures.
/// Widgety (ADR-030): APCore ← APWidgetData ← APWidgetUI (rozszerzenie), APPush (licznik z push)
/// i APFeatures (zapis migawki).
let package = Package(
  name: "APKit",
  defaultLocalization: "pl",
  platforms: [.iOS("27.0")],
  products: [
    .library(name: "APFeatures", targets: ["APFeatures"]),
    // Rozszerzenie powiadomień linkuje tylko to (bez SwiftUI i ekranów).
    .library(name: "APPush", targets: ["APPush"]),
    // Rozszerzenie widgetów: widoki i migawka, bez sieci i sesji.
    .library(name: "APWidgetUI", targets: ["APWidgetUI"]),
  ],
  dependencies: [
    .package(url: "https://github.com/apple/swift-openapi-generator", from: "1.10.0"),
    .package(url: "https://github.com/apple/swift-openapi-runtime", from: "1.8.0"),
    .package(url: "https://github.com/apple/swift-openapi-urlsession", from: "1.1.0"),
    .package(url: "https://github.com/pointfreeco/swift-snapshot-testing", from: "1.18.0"),
  ],
  targets: [
    .target(name: "APCore"),
    .target(name: "APDesign", dependencies: ["APCore"], resources: [.process("Resources")]),
    .target(name: "APSecurity", dependencies: ["APCore"]),
    .target(
      name: "APNetworking",
      dependencies: [
        "APCore",
        "APSecurity",
        .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
        .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession"),
      ],
      plugins: [.plugin(name: "OpenAPIGenerator", package: "swift-openapi-generator")]
    ),
    .target(name: "APSession", dependencies: ["APCore", "APSecurity", "APNetworking"]),
    .target(name: "APSync", dependencies: ["APCore", "APNetworking", "APSession"]),
    .target(name: "APPush", dependencies: ["APCore", "APSecurity", "APNetworking", "APSession", "APWidgetData"]),
    .target(name: "APWidgetData", dependencies: ["APCore"]),
    .target(name: "APWidgetUI", dependencies: ["APCore", "APDesign", "APWidgetData"]),
    .target(
      name: "APFeatures",
      dependencies: [
        "APCore", "APDesign", "APSecurity", "APNetworking", "APSession", "APSync", "APPush", "APWidgetData", "APWidgetUI",
      ]),
    .testTarget(name: "APCoreTests", dependencies: ["APCore"]),
    .testTarget(
      name: "APDesignTests",
      dependencies: [
        "APDesign",
        .product(name: "SnapshotTesting", package: "swift-snapshot-testing"),
      ],
      exclude: ["__Snapshots__"]
    ),
    .testTarget(name: "APNetworkingTests", dependencies: ["APNetworking"]),
    .testTarget(
      name: "APFeaturesTests",
      dependencies: [
        "APFeatures", "APCore", "APDesign",
        .product(name: "SnapshotTesting", package: "swift-snapshot-testing"),
      ],
      exclude: ["__Snapshots__"]
    ),
    .testTarget(name: "APSecurityTests", dependencies: ["APSecurity"]),
    .testTarget(name: "APSyncTests", dependencies: ["APSync", "APNetworking", "APCore"]),
    .testTarget(name: "APPushTests", dependencies: ["APPush", "APSession", "APNetworking", "APSecurity", "APCore"]),
    .testTarget(name: "APWidgetDataTests", dependencies: ["APWidgetData", "APCore"]),
    .testTarget(
      name: "APWidgetUITests",
      dependencies: [
        "APWidgetUI", "APWidgetData", "APCore", "APDesign",
        .product(name: "SnapshotTesting", package: "swift-snapshot-testing"),
      ],
      exclude: ["__Snapshots__"]
    ),
    .testTarget(name: "APSessionTests", dependencies: ["APSession", "APNetworking", "APSecurity", "APCore"]),
  ]
)
