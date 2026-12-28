# Sitefold for iPhone and iPad

Use [camera room scanning](CameraRooms.md) to create a measured floor plan without LiDAR, [RoomPlan](https://developer.apple.com/documentation/roomplan/roomcaptureview) for a LiDAR survey or [exterior photogrammetry](OriginalResolution.md) for the building exterior. With photos stored locally, the app works offline without an account, Python or a desktop during use.

The native app targets iOS and iPadOS 17 or later. Live camera rooms use [ARKit world tracking](https://developer.apple.com/documentation/arkit/understanding-world-tracking). Photo reconstruction requires Metal and overlapping images. A photo or video interior also requires a measured wall or a verified marker. Only **Scan with LiDAR** needs [RoomPlan support](https://developer.apple.com/documentation/roomplan/roomcapturesession/issupported). The web editor can import finished scans.

## Work on site

Open **Project studio** to [train splats](../docs/training.md) from a new local reconstruction, [remove furniture](../docs/removal.md) from a plan or photo, or [ask about the project](../docs/assistant.md). Supported devices can also use Apple's local language model for read-only question interpretation. The built-in tools work independently.

For [live scan](../docs/live-scan.md), allow local network access and pair with the other iPhone or iPad. Check the pairing code. Accepted scans go to that device until you end the session or change projects. The optional live wall preview uses RoomPlan and starts switched off.

## Install from source

### On an iPad with Swift Playground

1. Install Apple's [Swift Playground](https://apps.apple.com/app/swift-playground/id908519492). Save [Sitefold-iPad.zip](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-iPad.zip) in Files and tap the ZIP to expand it.
2. Open **Sitefold.swiftpm** in Swift Playground. Use [Run App](https://support.apple.com/guide/playgrounds-ipad/run-your-app-itc650868b1f/4.6/ipados/18.0) in full screen. Allow camera access when prompted. The package includes the editor and uses no third-party Swift dependencies.
3. Export a project backup to Files before replacing the playground or changing its app identity. This is a source project you run inside Apple's development app. It has not been field-tested in Swift Playground on a physical iPad.

To assemble the same package from a Git checkout, run `npm ci`, `npm run build` and `node scripts/ipad.mjs Sitefold.swiftpm` with Node 22 or newer, starting with a new destination.

### On iPhone or iPad with Xcode

Use Xcode with an iOS 17 or newer SDK. The automated build uses Xcode 26. The C++17 camera solver ships with the source. A signed installation from source requires a Mac and a physical iPhone or iPad running iOS or iPadOS 17 or newer. After installation, all scanning and reconstruction take place on the mobile device.

1. Unzip **Sitefold-iOS.zip** from the [release](https://github.com/tejeshdevdas-py/sitefold/releases/latest). Keep the `dist` and `ios` folders together. The ZIP already includes the standalone editor. If working from a Git checkout or GitHub’s automatic source archive, run `npm ci` and `npm run build` from the repository root with Node 22 or newer first. Repeat the build after changing the web editor.
2. Open **ios/Sitefold.xcodeproj**. Choose the Sitefold target, open **Signing & Capabilities** and select your development team. Use your own unique bundle identifier. No provisioning profile or signing identity is bundled.
3. Choose your paired device as the run destination. Follow [Apple’s device setup instructions](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device) and use **Product → Run**.
4. Choose **Photogrammetry → Reconstruct on device** for exterior photos. Use **Room capture → Scan with camera** to [generate a floor plan without LiDAR](CameraRooms.md). The first live capture asks for camera access. If denied, allow camera use in Settings and try again. You can also import files.

This is developer source. The ZIP cannot be installed directly on a phone. There is no App Store or TestFlight listing.

## Scan a room without LiDAR

In **Room capture → Scan with camera**, choose **Start live scan** to set the floor and walk around the room, [Walk the whole floor](Storeys.md) to continue upstairs, or [photos or video](Recognition.md) for a local reconstruction. See the [camera room guide](CameraRooms.md) for measurement checks and the [AR guide](ARPreview.md) for renovation previews.

## Capture an entire floor with LiDAR

1. Select **Room capture → Scan with LiDAR → Connected rooms → Start scan**. Include each wall and doorway. Tap **Finish room** and allow the room to finish processing.
2. Keep the camera uncovered while walking through the doorway. Stay on this floor. Choose **Next room** once inside the next space. If tracking is limited, hold still facing a well-lit wall before retrying.
3. Use **Finish floor** after the final room. Sitefold keeps one [AR session running across room captures](https://developer.apple.com/documentation/roomplan/roomcapturesession/stop(pausearsession:)) and uses [StructureBuilder](https://developer.apple.com/documentation/roomplan/structurebuilder/capturedstructure(from:)) to check that the processed rooms share a compatible coordinate system. If tracking breaks, finish with the rooms already captured or restart. Repeated scans of the same room and changes of storey are unsupported.
4. Choose **Save scans** to transfer a `*.sitefold-floor.json` file. Open it separately in **Room capture → Import scans**. The saved batch contains measurements and edited room names. It preserves whether the rooms shared a tracking frame. A project backup retains the final layout and manual corrections.
5. In **Align room scans**, check room names, types, furniture, joins and destination. The first room sets the origin on a fresh floor. To extend an existing layout, select that floor as the destination. Existing rooms, annotations and openings stay fixed. Choose **Merge floor** to commit all rooms together. A merge into an existing project can be undone in one step.

## How alignment works

Sitefold compares matching door or passage readings on opposite wall faces. Widths must agree within 12 cm. Position and orientation are solved together, and furniture rotates with its room. The search keeps up to eight candidate layouts per step. It prefers corroborating openings, greater shared wall coverage and aligned corners. Windows never establish a connection between independent scans.

In a connected capture, Sitefold can also match opposing walls near their tracked positions. Automatic adjustments are limited to 38 cm and 6° per join. These thresholds allow for partitions and small tracking discrepancies. They are matching tolerances, not an accuracy guarantee. Wall thickness is collapsed onto a shared line. Rooms retain their original dimensions.

Sitefold keeps the existing opening when both sides agree. It rejects room overlaps, incompatible overlapping openings and wall junctions cutting through an opening. It flags ambiguous matches, uncertain doors and conflicting readings for review. Select another layout or use **Match walls** to pair numbered faces and adjust the offset. The fixed wall runs clockwise. Sitefold will not merge a partially placed set. Remove a room explicitly if it belongs elsewhere.

Independent files have no common origin. A matching door can be coincidental, especially with standard sizes. Verify the arrangement and swings in the field. Connected sessions from different origins must be imported separately. The app accepts Sitefold JSON files, including single rooms from 0.4.0. It does not import arbitrary point clouds or USDZ meshes.

## Capture a single room with LiDAR

1. Choose **Room capture → Scan with LiDAR → Start scan** facing a corner. Move slowly, keep the full height of each wall in view and follow the prompts. Scan one room. Use **Finish scan** and wait for RoomPlan to process the result.
2. Review the outline. Expand the wall count for individual lengths and opening widths. Check the amber markers and notices. Toggle alignment, openings and furniture to see their effects. Enter a room name and type.
3. Choose **Save scan** to keep the original measurements plus the entered name as `*.sitefold-lidar.json`. Save before leaving the preview if you want to reuse the readings. The filters only affect the room added to your project.
4. Choose **Align with other rooms** to look for matching doors on the current floor or add more independent scans. **Add to floor** by itself leaves a small gap beside an occupied plan so you can position the room manually.
5. For a desktop copy of the scan, transfer the JSON file and choose **LiDAR capture → Import scans**. For the entire edited project, use **Export → Project backup** and **Import backup** on the receiving device. The native app and browser have separate storage.

## Privacy and accuracy

- The RoomPlan importer passes geometry, categories and confidence levels to the local editor. Room scans contain no camera frames. Exterior reconstruction also passes the textured surface to the editor. Backups and scans reveal the layout of a property. Keep them private.
- The web view accepts main-frame navigation only to its bundled HTML. The 32 MiB iOS share limit applies to editor files, including the measured interior of a detailed export. Swift writes full geometry and textures directly to disk. Export the detailed model separately before uninstalling or changing the bundle identifier.
- The scanner uses the [processed floor polygon](https://developer.apple.com/documentation/roomplan/capturedroom/surface/polygoncorners). Local corners are transformed into world space before projection onto the horizontal X/Z plane in metres. When the polygon is absent, unambiguous wall endpoints within 6 cm can form a single closed loop. Crossed, incomplete and disconnected outlines are rejected. Curved walls and multiple floor outlines need another capture or manual tracing.
- The longest perimeter edge can be made horizontal. Sitefold applies the same rotation and translation to the floor, openings and fixtures. Room height uses the median of usable wall heights, with a warning and an editable 2.7 m default if unavailable.
- Opening endpoints are matched to a parallel wall within 15 cm. Hinge directions and sill heights are not measured by this importer. Furniture uses rectangular footprints and the nearest available catalogue type. Unrecognized or misplaced objects are skipped with a notice. Amber marks indicate low [classification confidence](https://developer.apple.com/documentation/roomplan/capturedroom/confidence), not a physical error bound.
- Check important dimensions, door swings, furniture orientations and the placement of adjacent rooms against the site before relying on estimates. A scan is a planning aid.

## Join storeys

Finish the current capture before changing storeys. Scan the next storey in a new session and add it as **New floor** in the same project. The native adapter preserves [RoomPlan stair objects](https://developer.apple.com/documentation/roomplan/capturedroom/object/category-swift.enum/stairs) even when furniture is unchecked in the editor. It uses the long axis of the measured box as the run. Check the direction in the stair inspector. Use **Reverse arrow** if necessary, then **Confirm ascent**. Both plans should show the same uphill direction.

If only one level detected the staircase, mark its full footprint on the other plan using **Add furniture → Stairs**. From the project menu choose **Align by stairs**, review the overlays and tap **Align and build**. Use **Export → 3D building · GLB** to save or share the model with the native share sheet.

For a field check, measure two connected storeys independently. Scan from different compass bearings. Compare the resulting outer corners, storey elevations and stair cutout with reference measurements. Check a centred staircase in a symmetrical hall and a landing with separate incoming and outgoing flights. The simulator tests synthetic data. Live stair detection and sensor accuracy still require hardware testing.

## Add a photographic exterior

1. Open a measured project, finish merging the rooms and [align the floors](#join-storeys). Check that all exterior walls and heights are present. The interior supplies the metric scale.
2. Use **Project menu → Photogrammetry → Reconstruct on device**. If the project already has a mesh, tap **New set** first.
3. Choose **Original resolution** or **Compact** and select 6–400 images. Tap **Choose photos** or **Choose from Files**. The file picker accepts up to 64 MiB per file. Use locally stored photos for offline capture. For live capture, choose **Take photos**, move between exposures and tap **Finish and build** after the last shot. Live photos are temporary and are not saved to Photos.
4. Keep Sitefold in the foreground until processing finishes. It estimates the surface and texture locally, then fits the mesh to the measured floors. Cancelling leaves the previous model intact. Moving the app to the background during native capture or processing stops the job.
5. A single clear match opens in **Building** automatically. Tap **Undo** to restore the previous model. Reopen **Photogrammetry** to inspect the measured wall overlay. If prompted to review, check the entrance and corners on each storey, choose the correct orientation and adjust the offsets in centimetres. Confirm the fit, then tap **Merge with interior**. If walls are missing or the building is the wrong shape, start a new set.
6. Use **Export → Project backup** to keep an editable copy with preview textures. Detailed geometry and textures are stored separately on the capture device. Choose **Export GLB → Use detailed mesh** there to export them with the measured interior. **Embed exterior photos** starts off. Enabling this includes full image textures in a detailed export, including areas outside the building.

### Getting a useful reconstruction

Move the camera between frames. Aim for 70–80% overlap. Connect neighbouring sides at the corners and include the base of the walls, openings and distinctive surfaces. For pitched roofs, dormers and balconies, supply overlapping elevated views of each visible surface from different directions. Reflective windows, blank walls and moving trees can disrupt matching. A roof hidden from every image cannot be measured from those photos.

Use the same lens and avoid changing zoom. Include two heights and viewpoints that show depth around corners. The app uses [AVFoundation](https://developer.apple.com/documentation/avfoundation/avcapturephotooutput) for individual shots and the bundled [SitefoldVision](Vision) code for feature detection, matching, self-calibration, pose estimation and bundle adjustment. Both modes rely on clear images and sufficient overlap. Large buildings, thin railings and recesses can lose detail or fail to reconstruct.

### Try the example without scanning a property

Unzip [Rowan-Capture.zip](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Capture.zip) in Files. In Sitefold, choose **Project menu → Import backup** and open the enclosed `Rowan-House.sitefold`. This file has two interior floors and no exterior mesh. Use **Photogrammetry → Reconstruct on device → Choose from Files** and select all 40 JPEGs in the `photos` folder. This is a synthetic input set. The separate Rowan-House.glb file is the desktop reference. The native regression uses the same photographs without supplied poses.

### What the automatic merge checks

Both modes make a small preview of the same depth maps used to create the detailed model. An offline worker estimates vertical direction, heading, scale and position using the ground, wall planes, floor heights and evidence of openings. The review overlays that preview on the measured rooms. The full export uses the same fit and includes any orientation and offset adjustments. The measured rooms, stairs, furniture and annotations stay fixed.

The app applies a result automatically only if the alignment score is at least 0.80, median wall gap is at most 10 cm, project bounds match and there are no warnings or alternate orientations. The score is a geometric heuristic. A small wall gap does not certify roof heights, scale or survey accuracy. Symmetric plans can require a human decision.

If a valid mesh cannot be aligned, Sitefold keeps one failed result in memory for up to ten minutes. Correct the floor plan and reopen **Photogrammetry → Retry alignment** in the same project. **Discard capture**, a new reconstruction or closing the editor clears it. After ten minutes use **Manage detailed models → Fit to this project** to reuse a saved model. Missing surfaces require another capture.

The preview accepts up to 350,000 triangles, 400,000 vertices, a 4096-pixel atlas and a 30 MiB transfer. The [detailed archive](OriginalResolution.md) is independent of these limits. Temporary inputs and working depth maps are removed after processing. Sitefold also checks for abandoned capture folders at launch. Photos selected from your library remain there. No files are sent to a reconstruction server.

### Other photo options

Choose **Photogrammetry → Import mesh** to open an existing Sitefold `.sfmesh`, including output from the [optional desktop engine](../photogrammetry/README.md).

After checking the floor alignment and heights, open **Exterior photos** from the project menu. Choose up to four straight-on pictures of different sides, including the ground and roofline. Check the side assignments, drag any misplaced corners or roof points and verify the estimated rise. Tap **Build exterior** and hide the roof to inspect the registered interior. See the [photo guide](../README.md#reconstruct-an-exterior-from-photos) for the limits of the single-roof fit.

For a field check, compare an independent height measurement with the roof estimate and check known doors and windows on each side.

## Verification

The macOS checks exercise scene transforms, triangle strips, mirrored winding, UV seams, embedded textures and a synthetic textured USDZ. The simulator checks a camera floor plan from synthetic wall patches and the unsupported-device sheet and forwards that test model through the native converter, WebKit and the local alignment worker. The fixture is restricted to the test bundle. Regenerate it with `node scripts/fixture.mjs` after installing the browser test dependencies. The offline test in `scripts/device.mjs` simulates the native response and verifies automatic merging, cancellation, unchanged room data, undo and review. The unposed regression exercises the camera solver on macOS. Physical camera capture still needs device testing.

To check the full pipeline, start with a small asymmetric building. Put the device in airplane mode after saving the images locally. Reconstruct the same project using the picker and **Take photos**. Compare identifiable openings and roof heights with independent measurements, repeat with missing sides, then cancel and retry. Export a backup and a textured GLB. Reopen the backup and verify that the interior dimensions and openings match the original.

Both Linux and macOS compile `Scan.swift` with `Tests/main.swift` and pipe a synthetic rotated room into the production JavaScript importer in `Tests/check.mjs`. The macOS workflow also builds an unsigned iOS app and runs `EditorUITests` on an iPhone simulator. Use **Product → Test** with a clean simulator to exercise the embedded editor and the unsupported-device message. The browser test in `scripts/lidar.mjs` substitutes a camera response to exercise the editor and native file exchange. A simulator cannot establish physical scan accuracy.

For a hardware check, scan two measured rooms joined by an off-centre door. Include a window and an off-centre object. Compare the projected dimensions, shared doorway, room orientation and left/right placement with the site. Test camera denial, cancellation, backgrounding between rooms and retry. Repeat offline, save the scans, import them on a second device and compare the floor after reopening a project backup. Document the device, OS version and measured differences without sharing private floor plans.
