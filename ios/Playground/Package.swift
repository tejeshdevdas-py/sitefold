// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: "Sitefold",
    platforms: [.iOS("17.0")],
    products: [
        .iOSApplication(
            name: "Sitefold",
            targets: ["AppModule"],
            bundleIdentifier: "io.github.tejeshdevdas-py.Sitefold",
            displayVersion: "0.21.0",
            bundleVersion: "1",
            appIcon: .asset("AppIcon"),
            accentColor: .presetColor(.green),
            supportedDeviceFamilies: [.pad, .phone],
            supportedInterfaceOrientations: [
                .portrait, .landscapeLeft, .landscapeRight,
                .portraitUpsideDown(.when(deviceFamilies: [.pad]))
            ],
            capabilities: [
                .localNetwork(purposeString: "Find another Sitefold device to exchange scans during a live session.",
                              bonjourServiceTypes: ["_sitefold-live._tcp", "_sitefold-live._udp"]),
                .camera(purposeString: "Scan interior rooms and capture exterior photos to build your 3D model on this device.")
            ]
        )
    ],
    targets: [
        .target(
            name: "SitefoldVision",
            path: "Vision",
            publicHeadersPath: "include",
            linkerSettings: [.linkedLibrary("c++")]
        ),
        .executableTarget(
            name: "AppModule",
            dependencies: ["SitefoldVision"],
            path: ".",
            exclude: ["Vision"],
            resources: [
                .process("Assets.xcassets"),
                .copy("PrivacyInfo.xcprivacy"),
                .copy("Sitefold.html"),
                .copy("LICENSE"),
                .copy("THIRD_PARTY.txt")
            ]
        )
    ],
    cxxLanguageStandard: .cxx17
)
