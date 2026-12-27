# Sitefold for iPhone and iPad

Use the native scanner to capture one room, review a measured plan and edit it offline. The camera view uses [Apple RoomPlan](https://developer.apple.com/documentation/roomplan/roomcaptureview). The same Sitefold editor that runs in the browser is bundled in a local WKWebView. The app can work in airplane mode after installation.

## Install from source

You need a Mac with Xcode 16.4 or newer and a physical iPhone or iPad running iOS or iPadOS 17 or newer. The device must [support RoomPlan](https://developer.apple.com/documentation/roomplan/roomcapturesession/issupported) for live capture. You can try file import and the synthetic sample without LiDAR.

1. Unzip **Sitefold-iOS.zip** from the [release](https://github.com/tejeshdevdas-py/sitefold/releases/latest). Keep the `dist` and `ios` folders together. The ZIP already includes the standalone editor. If working from a Git checkout or GitHub’s automatic source archive, run `npm ci` and `npm run build` from the repository root with Node 22 or newer first. Repeat the build after changing the web editor.
2. Open **ios/Sitefold.xcodeproj**. Choose the Sitefold target, open **Signing & Capabilities** and select your development team. Use your own unique bundle identifier. No provisioning profile or signing identity is bundled.
3. Choose your paired device as the run destination. Follow [Apple’s device setup instructions](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device) and use **Product → Run**.
4. Choose **LiDAR capture → Scan with LiDAR**. The first request asks for camera access. If denied, allow camera use in Settings and try again. A device without a supported sensor can still import files.

This is developer source. The ZIP cannot be installed directly on a phone. There is no App Store or TestFlight listing.

## From scan to project

1. Choose **Start scan** facing a corner. Move slowly, keep the full height of each wall in view and follow the prompts. Scan one room. Use **Finish scan** and wait for RoomPlan to process the result.
2. Review the outline. Expand the wall count for individual lengths and opening widths. Check the amber markers and notices. Toggle alignment, openings and furniture to see their effects. Enter a room name and type.
3. Choose **Save scan** to keep the original measurements plus the entered name as `*.sitefold-lidar.json`. Save before leaving the preview if you want to reuse the readings. The filters only affect the room added to your project.
4. Add the room to the selected floor, a new floor or a new project. Separate scans start in independent coordinate systems, so the editor places the new room beside an occupied plan with a small gap. Drag the room into place and check shared doors. Use **Undo** to remove an addition to an existing project.
5. For a desktop copy of the scan, transfer the JSON file and choose **LiDAR capture → Import scan**. For the entire edited project, use **Export → Project backup** and **Import backup** on the receiving device. The native app and browser have separate storage.

## Privacy and accuracy

- Sitefold passes only geometry, categories and confidence levels from the scanner to its local editor. It does not record camera frames in the scan, send measurements to a server or require a Sitefold account. Backups and scans reveal the layout of a property. Keep them private.
- The web view accepts main-frame navigation only to its bundled HTML. Native sharing uses an iOS share sheet with a 32 MiB limit per export. Save a backup before uninstalling or changing the bundle identifier.
- The scanner uses the [processed floor polygon](https://developer.apple.com/documentation/roomplan/capturedroom/surface/polygoncorners). Local corners are transformed into world space before projection onto the horizontal X/Z plane in metres. When the polygon is absent, unambiguous wall endpoints within 6 cm can form a single closed loop. Crossed, incomplete and disconnected outlines are rejected. Curved walls and multiple floor outlines need another capture or manual tracing.
- The longest perimeter edge can be made horizontal. Sitefold applies the same rotation and translation to the floor, openings and fixtures. Room height uses the median of usable wall heights, with a warning and an editable 2.7 m default if unavailable.
- Opening endpoints are matched to a parallel wall within 15 cm. Hinge directions and sill heights are not measured by this importer. Furniture uses rectangular footprints and the nearest available catalogue type. Unrecognized or misplaced objects are skipped with a notice. Amber marks indicate low [classification confidence](https://developer.apple.com/documentation/roomplan/capturedroom/confidence), not a physical error bound.
- Check important dimensions, door swings, furniture orientations and the placement of adjacent rooms against the site before relying on estimates. A scan is a planning aid.

## Verification

Both Linux and macOS compile `Scan.swift` with `Tests/main.swift` and pipe a synthetic rotated room into the production JavaScript importer in `Tests/check.mjs`. The macOS workflow also builds an unsigned iOS app and runs `EditorUITests` on an iPhone simulator. Use **Product → Test** with a clean simulator to exercise the embedded editor and the unsupported-device message. The browser test in `scripts/lidar.mjs` substitutes a camera response to exercise the editor and native file exchange. A simulator cannot establish physical scan accuracy.

For a hardware check, use a measured asymmetric room. Capture a known door, a window and an off-centre object. Compare the projected dimensions and their left/right placement with the room. Test camera denial, cancellation, backgrounding and retry. Repeat offline, save the scan, import it on a second device and compare the room after reopening a project backup. Document the device, OS version and measured differences without sharing private floor plans.
