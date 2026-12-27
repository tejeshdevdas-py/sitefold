# Sitefold for iPhone and iPad

Use the native scanner to capture a single room or up to 12 adjoining rooms on one floor. The camera view uses [Apple RoomPlan](https://developer.apple.com/documentation/roomplan/roomcaptureview). The same Sitefold editor that runs in the browser is bundled in a local WKWebView. The app can work in airplane mode after installation.

## Install from source

You need a Mac with Xcode 16.4 or newer and a physical iPhone or iPad running iOS or iPadOS 17 or newer. The device must [support RoomPlan](https://developer.apple.com/documentation/roomplan/roomcapturesession/issupported) for live capture. You can try file import and the synthetic sample without LiDAR.

1. Unzip **Sitefold-iOS.zip** from the [release](https://github.com/tejeshdevdas-py/sitefold/releases/latest). Keep the `dist` and `ios` folders together. The ZIP already includes the standalone editor. If working from a Git checkout or GitHub’s automatic source archive, run `npm ci` and `npm run build` from the repository root with Node 22 or newer first. Repeat the build after changing the web editor.
2. Open **ios/Sitefold.xcodeproj**. Choose the Sitefold target, open **Signing & Capabilities** and select your development team. Use your own unique bundle identifier. No provisioning profile or signing identity is bundled.
3. Choose your paired device as the run destination. Follow [Apple’s device setup instructions](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device) and use **Product → Run**.
4. Choose **LiDAR capture → Scan with LiDAR**. The first request asks for camera access. If denied, allow camera use in Settings and try again. A device without a supported sensor can still import files.

This is developer source. The ZIP cannot be installed directly on a phone. There is no App Store or TestFlight listing.

## Capture an entire floor

1. Select **Connected rooms → Start scan**. Include each wall and doorway. Tap **Finish room** and allow the room to finish processing.
2. Keep the camera uncovered while walking through the doorway. Stay on this floor. Choose **Next room** once inside the next space. If tracking is limited, hold still facing a well-lit wall before retrying.
3. Use **Finish floor** after the final room. Sitefold keeps one [AR session running across room captures](https://developer.apple.com/documentation/roomplan/roomcapturesession/stop(pausearsession:)) and uses [StructureBuilder](https://developer.apple.com/documentation/roomplan/structurebuilder/capturedstructure(from:)) to check that the processed rooms share a compatible coordinate system. If tracking breaks, finish with the rooms already captured or restart. Repeated scans of the same room and changes of storey are unsupported.
4. Choose **Save scans** to transfer a `*.sitefold-floor.json` file. Open it separately in **LiDAR capture → Import scans**. The saved batch contains measurements and edited room names. It preserves whether the rooms shared a tracking frame. A project backup retains the final layout and manual corrections.
5. In **Align room scans**, check room names, types, furniture, joins and destination. The first room sets the origin on a fresh floor. To extend an existing layout, select that floor as the destination. Existing rooms, annotations and openings stay fixed. Choose **Merge floor** to commit all rooms together. A merge into an existing project can be undone in one step.

## How alignment works

Sitefold compares matching door or passage readings on opposite wall faces. Widths must agree within 12 cm. Position and orientation are solved together, and furniture rotates with its room. The search keeps up to eight candidate layouts per step. It prefers corroborating openings, greater shared wall coverage and aligned corners. Windows never establish a connection between independent scans.

In a connected capture, Sitefold can also match opposing walls near their tracked positions. Automatic adjustments are limited to 38 cm and 6° per join. These thresholds allow for partitions and small tracking discrepancies. They are matching tolerances, not an accuracy guarantee. Wall thickness is collapsed onto a shared line. Rooms retain their original dimensions.

Sitefold keeps the existing opening when both sides agree. It rejects room overlaps, incompatible overlapping openings and wall junctions cutting through an opening. It flags ambiguous matches, uncertain doors and conflicting readings for review. Select another layout or use **Match walls** to pair numbered faces and adjust the offset. The fixed wall runs clockwise. Sitefold will not merge a partially placed set. Remove a room explicitly if it belongs elsewhere.

Independent files have no common origin. A matching door can be coincidental, especially with standard sizes. Verify the arrangement and swings in the field. Connected sessions from different origins must be imported separately. The app accepts Sitefold JSON files, including single rooms from 0.4.0. It does not import arbitrary point clouds or USDZ meshes.

## Capture a single room

1. Choose **Start scan** facing a corner. Move slowly, keep the full height of each wall in view and follow the prompts. Scan one room. Use **Finish scan** and wait for RoomPlan to process the result.
2. Review the outline. Expand the wall count for individual lengths and opening widths. Check the amber markers and notices. Toggle alignment, openings and furniture to see their effects. Enter a room name and type.
3. Choose **Save scan** to keep the original measurements plus the entered name as `*.sitefold-lidar.json`. Save before leaving the preview if you want to reuse the readings. The filters only affect the room added to your project.
4. Choose **Align with other rooms** to look for matching doors on the current floor or add more independent scans. **Add to floor** by itself leaves a small gap beside an occupied plan so you can position the room manually.
5. For a desktop copy of the scan, transfer the JSON file and choose **LiDAR capture → Import scans**. For the entire edited project, use **Export → Project backup** and **Import backup** on the receiving device. The native app and browser have separate storage.

## Privacy and accuracy

- Sitefold passes only geometry, categories and confidence levels from the scanner to its local editor. It does not record camera frames in the scan, send measurements to a server or require a Sitefold account. Backups and scans reveal the layout of a property. Keep them private.
- The web view accepts main-frame navigation only to its bundled HTML. Native sharing uses an iOS share sheet with a 32 MiB limit per export. Save a backup before uninstalling or changing the bundle identifier.
- The scanner uses the [processed floor polygon](https://developer.apple.com/documentation/roomplan/capturedroom/surface/polygoncorners). Local corners are transformed into world space before projection onto the horizontal X/Z plane in metres. When the polygon is absent, unambiguous wall endpoints within 6 cm can form a single closed loop. Crossed, incomplete and disconnected outlines are rejected. Curved walls and multiple floor outlines need another capture or manual tracing.
- The longest perimeter edge can be made horizontal. Sitefold applies the same rotation and translation to the floor, openings and fixtures. Room height uses the median of usable wall heights, with a warning and an editable 2.7 m default if unavailable.
- Opening endpoints are matched to a parallel wall within 15 cm. Hinge directions and sill heights are not measured by this importer. Furniture uses rectangular footprints and the nearest available catalogue type. Unrecognized or misplaced objects are skipped with a notice. Amber marks indicate low [classification confidence](https://developer.apple.com/documentation/roomplan/capturedroom/confidence), not a physical error bound.
- Check important dimensions, door swings, furniture orientations and the placement of adjacent rooms against the site before relying on estimates. A scan is a planning aid.

## Join storeys

Finish the current capture before changing storeys. Scan the next storey in a new session and add it as **New floor** in the same project. The native adapter preserves [RoomPlan stair objects](https://developer.apple.com/documentation/roomplan/capturedroom/object/category-swift.enum/stairs) even when furniture is unchecked in the editor. It uses the long axis of the measured box as the run. Check the direction in the stair inspector. Use **Reverse arrow** if necessary, then **Confirm ascent**. Both plans should show the same uphill direction.

If only one level detected the staircase, mark its full footprint on the other plan using **Add furniture → Stairs**. From the project menu choose **Align by stairs**, review the overlays and tap **Align and build**. Use **Export → 3D building · GLB** to save or share the model with the native share sheet. Check the 32 MiB share limit for larger exports.

For a field check, measure two connected storeys independently. Scan from different compass bearings. Compare the resulting outer corners, storey elevations and stair cutout with reference measurements. Check a centred staircase in a symmetrical hall and a landing with separate incoming and outgoing flights. The simulator tests synthetic data. Live stair detection and sensor accuracy still require hardware testing.

## Add a photographic exterior

For multi-angle photos or complex rooflines, save **Export → Project backup** and transfer it with the photos to the [local desktop engine](../photogrammetry/README.md). Open the merged backup on the device, or choose **Photogrammetry → Import mesh** on the original project and inspect the measured-wall overlay. The native app provides RoomPlan capture, mesh review and GLB export. Multi-view reconstruction runs on the computer.

After checking the floor alignment and heights, open **Exterior photos** from the project menu. Choose up to four straight-on pictures of different sides, including the ground and roofline. Check the side assignments, drag any misplaced corners or roof points and verify the estimated rise. Tap **Build exterior** and hide the roof to inspect the registered interior. See the [photo guide](../README.md#reconstruct-an-exterior-from-photos) for the limits of the single-roof fit.

The photos are processed locally. Project backups include fitted images. **Embed exterior photos** is off by default in the GLB export. Review textures for private details before sharing. For a field check, compare an independent height measurement with the roof estimate and check known doors and windows on each side.

## Verification

Both Linux and macOS compile `Scan.swift` with `Tests/main.swift` and pipe a synthetic rotated room into the production JavaScript importer in `Tests/check.mjs`. The macOS workflow also builds an unsigned iOS app and runs `EditorUITests` on an iPhone simulator. Use **Product → Test** with a clean simulator to exercise the embedded editor and the unsupported-device message. The browser test in `scripts/lidar.mjs` substitutes a camera response to exercise the editor and native file exchange. A simulator cannot establish physical scan accuracy.

For a hardware check, scan two measured rooms joined by an off-centre door. Include a window and an off-centre object. Compare the projected dimensions, shared doorway, room orientation and left/right placement with the site. Test camera denial, cancellation, backgrounding between rooms and retry. Repeat offline, save the scans, import them on a second device and compare the floor after reopening a project backup. Document the device, OS version and measured differences without sharing private floor plans.
