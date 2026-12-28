# Sitefold

Scan connected rooms, align floors by their staircases and reconstruct the outside of a building from photos. Sitefold runs locally in a browser and as an iOS app with RoomPlan and an independent camera solver. You can export a furnished 3D model, trace drawings, compare renovations and price changes from measured quantities without a Sitefold account or API keys.

**[Open Sitefold](https://tejeshdevdas-py.github.io/sitefold/)** · [Download the standalone app](https://github.com/tejeshdevdas-py/sitefold/releases/latest/download/Sitefold.html) · [Source releases](https://github.com/tejeshdevdas-py/sitefold/releases) · [Improvement log](docs/iterations.md) · [MIT license](LICENSE)

## New in 0.21

Open the project menu and choose **Project studio**.

| Tool | Try it |
| --- | --- |
| [Digital twin → Train splats](docs/training.md) | Train the practice cabin offline, or fit [40 calibrated views of Rowan House](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan.sftrain) on Balanced. On iPhone and iPad, use a new local exterior reconstruction. Pause, resume, orbit and export a directional PLY. |
| [Furniture removal](docs/removal.md) | Review automatic photo masks, protect openings, then save an edited copy. Clear movable furniture from a room, floor or all floors with one undo. |
| [Live scan](docs/live-scan.md) | Pair two devices. Follow provisional walls from an opted-in RoomPlan scan, then review the delivered geometry before adding it. |
| [Assistant](docs/assistant.md) | Ask “How much floor area is in the kitchen?” then “How many boxes at 1.2 m² per box?” Review proposed edits before applying them. |

[See the training comparison](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Training.png) · [Download the trained model](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Trained.ply) · [Reproduce the results](docs/training.md#implementation-and-reproduction)

The trainer uses bounded, downscaled images. The results above use synthetic cameras and geometry. Furniture removal estimates obscured surfaces. Nearby pairing, Apple Intelligence and sustained mobile training still need physical-device checks.

## Survey and renovation tools

Open the project menu and choose **Project studio**. Check a wall against a field measurement, compare two visits, preview a renovation or export building sections. See the [walkthrough and limits](docs/studio.md).

Try [the two-storey sample](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-Example.sitefold) with **Project menu → Import backup**. Open **Project studio → Drawings → Sections** and move the cut across the stairs. The [matching IFC](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-Example.ifc) opens in an independent BIM reader.

## Scan a room without LiDAR

Choose **Room capture → Scan with camera** in the [native app](ios/README.md). Live scans use the rear camera and motion sensors. [Walk through several rooms and levels](ios/Storeys.md) in one session or start with [photos or video](ios/Recognition.md). Set the scale of image-based scans with a known wall length or a verified marker. Check another dimension independently. Review the ceiling, suggested openings and furniture before accepting them.

See the [camera room guide](ios/CameraRooms.md) for capture, measurement and accuracy limits. Both methods run locally on iOS and iPadOS 17 or later. A physical-device accuracy study is still needed. Try the [Studio example](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Studio-Capture.zip) with its 64 indoor images, 5.20 m reference wall and generated room scan.

## Reconstruct on iPhone and iPad

The [native app](ios/README.md) processes overlapping photos, fits the textured mesh to the measured floors and exports the combined model on the device. It runs without a desktop, Python or a reconstruction service. Use [the app playground for iPad](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-iPad.zip) or [the Xcode project for iPhone and iPad](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-iOS.zip). The iPhone build needs signing before installation.

1. Use **Room capture** to scan the interior or open a measured project. Align multi-storey plans by their stairs first.
2. Select **Project menu → Photogrammetry → Reconstruct on device** on an iPhone or iPad with iOS or iPadOS 17 or later and Metal. **Compact** reduces memory use on older devices. **Original resolution** keeps fine roof and balcony details. Both use [Sitefold’s camera calibration and reconstruction](ios/OriginalResolution.md). You can take photos or import existing images. Only the optional RoomPlan scanner needs LiDAR.
3. Clear matches open directly in the building view. Use **Undo** to revert. For uncertain fits, check the entrance and corners against the turquoise wall overlay, then confirm **Merge with interior**.
4. Open **Export GLB** on the capture device and keep **Use detailed mesh** selected. The regular editor and project backups use a compact preview. Choose **Embed exterior photos** only if you intend to share full image textures.

![Measured interior aligned with the synthetic Rowan House exterior](docs/device-alignment.png)

*Alignment test with a simulated native reply. The synthetic Rowan House mesh came from the desktop example below. Its fit does not measure phone camera accuracy.*

See the [capture guide](ios/README.md#add-a-photographic-exterior) for hardware checks, limitations on large buildings and sharing options. Browser users can inspect and export a merged project. Live LiDAR and on-device photogrammetry require the native app.

## Reconstruct a building from multiple angles

![Rowan House recovered from forty unposed photos, with a cross gable, dormer and balcony](docs/photogrammetry.png)

The [desktop engine](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-Desktop.zip) estimates camera poses, matches depth across views and builds a textured exterior mesh. It fits that surface to the measured interior using walls, floor heights and openings. Visible dormers, balconies and intersecting roofs can be recovered without selecting a roof template.

Extract the desktop package, run `python start_sitefold.py` and import your measured project backup. Choose **Photogrammetry → Choose photo set → Reconstruct and align**. Review the measured wall overlay, then **Merge with interior**. For unattended processing, the [batch command](photogrammetry/README.md#automatic-batch-merge) writes a merged project directly.

Use overlapping views from multiple heights with visible roof details. The engine requires enough common wall geometry for registration. It can leave holes or noise where the images lack detail. See the [capture and setup guide](photogrammetry/README.md) for limitations, privacy and the synthetic verification procedure.

Try the synthetic Rowan House example in the browser with **Project menu → Import backup** followed by **3D view**. [Editable example](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-House.sitefold) · [Textured GLB](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-House.glb) · [Input photos and interior](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Capture.zip)

![Alder House with a fitted tile roof and brick elevations on a two-storey plan](docs/exterior.png)

## Reconstruct an exterior from photos

Try **Project menu → Exterior photos → Try Alder House → Build example**. This creates a separate project with a furnished interior, connecting stairs and [four synthetic views](docs/exterior-example.md). Hide the roof or separate the floors to look inside.

1. Import or draw the interior first. Align the floors and check their heights. Sitefold uses these plans for scale and leaves the measured rooms in place.
2. Take a separate picture of each accessible side from as close to straight on as possible. Include both corners, the base of the walls, eaves and entire roof. Include a gable end for a better height estimate. Keep trees, people and parked cars out of the frame where possible.
3. Choose **Exterior photos → Choose photos** from the project menu. Select one to four photos of up to 32 MB each. JPEG, PNG and WebP work across browsers. Other formats depend on device support. Optional filenames such as `front.jpg` and `right.jpg` help distinguish similar sides.
4. Review the suggested sides, wall corners and roof points. The fitter uses image edges, wall proportions and known opening positions. Swap sides as needed and drag the points to correct perspective. Confirm uncertain matches before building.
5. Check the estimated roof. Adjust its type, rise, ridge direction or overhang and optionally add a close-up roof texture. Choose **Build exterior** to apply the surfaces and open the 3D view.

![Reviewing wall corners, the roof outline and side assignments](docs/photo-fit.png)

The model projects photos onto exterior panels and fits a single flat, gable or hip roof over the upper floor. It works best with simple buildings. Unseen facades lack photographic detail. Occlusions, reflections and shadows can remain in textures. Recesses, dormers and intersecting roofs need further modelling. This is a geometric approximation, with no dense point cloud inferred from the photos. Check inferred heights against site measurements.

**Privacy and export.** Images are processed on the device. Saved projects and backups contain the fitted surfaces. To edit the original outline after reopening a project, supply the photo again. **Export → 3D building · GLB** keeps the geometry and leaves images out by default. Enable **Embed exterior photos** for a textured model. Anyone with that file can extract the textures. Check for addresses, faces and reflections before sharing.

![The three floors of Juniper House connected by two flights of stairs](docs/stair-building.png)

## Align floors by their staircases

Open the project menu and choose **Align by stairs → Try three floors → Align and build**. Juniper House is a separate example with 15 rooms and two flights. Its upper floors start in unrelated positions and orientations. Choose **Exploded** to inspect the stairs and openings, **Stacked** to reassemble the house, or **Roof** to cover the exposed rooms.

1. Capture one storey at a time. Use **New floor** for each additional survey in the same project. Put floors in bottom-to-top order using the floor menu. Sitefold keeps the lowest floor fixed.
2. Select each stair to check its width, run and arrow. The arrow should point uphill on **both** plans. For a missing flight use **Add furniture → Stairs** and place the centre of its full footprint inside a room. Mark the same flight on both storeys. Use **Stair connection** to distinguish separate arriving and departing flights at a landing.
3. When you import stairs next to another floor with stairs, the alignment review opens automatically. You can also choose **Align by stairs** from the project or floor menu. Check each floor pair in **Overlay**. If the stair direction or placement is ambiguous, review the alternatives before accepting. A central flight in a symmetrical room can admit two orientations.
4. Choose **Align and build**. Sitefold rotates and moves each upper floor together with its fixtures, dimensions, notes, plan image and comparison layout. One Undo restores all original positions. Use **Project backup** for an editable copy.
5. Choose **Export → 3D building · GLB**. The self-contained model includes all drawn floors in metres, walls, framed openings, furniture, connecting steps and an optional roof. Exploded spacing, camera position and floor isolation do not affect the file. The export excludes notes, reference drawings and field attachments. Fitted exterior textures are optional. The suggested filename uses the project name.

![Reviewing two linked staircases and proposed three-floor alignment](docs/align-stairs.png)

The matcher checks flight dimensions, axes, shared centres and floor outlines. It allows up to 12 eligible stairs per direction on a floor. A stack requires a match at every level. Keep each footprint inside a single room and clear of other shafts. Stair openings are drawn in 3D only. Room areas and estimates still use the full measured polygons. Each storey rises by its tallest room height. Stair counts, rails, slab thickness, opening details and flat roof geometry are illustrative. Verify actual heights, stair direction and exterior details on site. Winding or curved staircases and split levels need separate modelling.

## Explore a building

Open **3D view → Building** to orbit the whole model. Switch between **Stacked** and **Exploded**, drag the gap slider or isolate a floor. The display gap has no effect on measurements or exported elevations. The camera button saves a PNG.

The sample has 11 rooms on two floors. If you already have a project open, choose **Open example copy** from the project menu to try the latest example without changing your work. Use Ctrl/⌘ K to find a room, floor or tool.

The floor menu lets you duplicate a layout with or without furniture, reorder storeys and align an imported floor to another one. **Align floors** uses a common bounding-box anchor or a typed horizontal and vertical offset. The overlay in **View options → Floor below** helps check the fit. Duplicate floors start without notes, photos, reference drawings or saved comparisons.

## Compare a renovation

Open **Compare** on the sample ground floor. Move the divider across the kitchen and living room, switch to **Changes** to see edited walls and openings, or view the two layouts side by side. Expand the project estimate to inspect quantity and price differences.

![A draggable divider compares the original layout with the current renovation](docs/compare.png)

For your own project, save a named baseline before editing. Each floor has one baseline. It keeps room geometry, names, openings, furniture, finishes and dimensions. Restore keeps live notes and photos and blocks the operation if any note would be outside its original room. Save, replace, clear and restore all support Undo.

Both layouts use the current rates, waste, box coverage and taxes. Only the selected floor changes in the comparison. When a priced room or floor is missing on either side, the comparison identifies the missing scope and withholds totals. Rates are illustrative in the example.

## Check a layout

**Plan review** flags door swings, furniture placement, wall alignment, opening junctions and rooms without a connection. Filter by floor or category and jump to a finding. Try the sample’s bathroom door, which swings into the sink. These checks use the drawn geometry. They check each floor separately and do not assess stairs or building-code compliance.

![An editable floor plan with six available floor finishes](docs/floor-plan.png)

Choose a room to change its floor finish. The 2D plan and 3D model use the same selection. In **Estimate → Floor finishes**, choose a material to price the combined area of all rooms using that finish. The schedule shows measured areas before waste. Each linked line recalculates after a room changes material. Other lines keep their existing scope, so check for overlapping charges when adding rates.

## Align and merge LiDAR scans

The [iOS project and setup guide](ios/README.md) include a native RoomPlan scanner and the offline editor. The RoomPlan option requires [devices with LiDAR](https://developer.apple.com/documentation/roomplan/roomcapturesession/issupported). There is no App Store or TestFlight build.

Try **Room capture → Try four room scans** in the new native app or **LiDAR capture → Try four room scans** in the browser. Sitefold aligns four independent surveys into a 66 m² floor. The bathroom connects through the kitchen even though its file arrives first. Choose **Merge floor** to edit the rooms and walk through them in 3D. A new floor is selected by default if the current one is occupied.

![Four scans aligned into an editable apartment with three shared openings](docs/merge-scans.png)

- **On iPhone or iPad**, choose **Scan with LiDAR → Connected rooms**. Capture one room, tap **Finish room**, walk into an adjacent room and tap **Next room**. Keep the camera tracking. Use **Finish floor** after the last room. The scanner uses [Apple’s continuous tracking workflow](https://developer.apple.com/documentation/roomplan/scanning-the-rooms-of-a-single-structure).
- **With saved scans**, choose **Import scans** and select up to 12 Sitefold room JSON files together, or open a connected floor file by itself. Independent scans use matching doors and passages. A connected capture also has measured positions for matching walls. Choose **Align with other rooms** during single-room review to extend a floor.
- **Before merging**, check alternative layouts and the amber marks. For an unmatched room, choose **Match walls** and select a face on each room using the numbered diagrams. Pick an alignment and optionally slide along the fixed wall. Resolve all rooms or remove the ones you want to leave out.
- **Choose the destination**. Selecting an occupied floor keeps its existing rooms fixed and matches the scans against them. A new floor or project uses the first scan as its reference. One Undo reverses a merge into an existing project.

**Save scans** exports the selected source measurements and room names. Use **Export → Project backup** after merging to keep the chosen alignment, room types and subsequent edits. Read the [matching rules and limits](ios/README.md#how-alignment-works) before using a floor for estimates.

## Review a single scan

Choose **Single room** in the native scanner or open a single JSON file with **Import scans**. Choose **Try a sample scan** to practice without hardware. The example below is synthetic. The amber mark identifies a chair to check.

![Reviewing a synthetic L-shaped room with a low-confidence chair detection](docs/lidar-review.png)

## Scan a drawing

Open the **Willow Residence** menu and choose **Scan or trace plan → Try a sample drawing → Use 10 m reference → Detect rooms**. Review the two rooms, two doors and two windows. Check **Add starter furniture**, choose **Add floor** and open **3D view**. An occupied floor stays intact. The scan goes onto a new floor.

![A review step overlays two detected rooms, doors and windows on the practice drawing](docs/scan-review.png)

For your own plan, load an image or photograph a flat drawing. Use **Straighten** to correct perspective, then mark the ends of a long known distance and enter its length. Detection runs on your device. Check each room against the original. You can rename rooms, change room and opening types, and exclude unwanted detections. In the editor, turn on **View options → Plan image** to compare the outlines.

Detection works best with high-contrast, mostly horizontal and vertical walls. It uses line geometry, enclosed areas, gaps and swing arcs. Dimensions suggest room types. The practice drawing supplies its own names. Imported text and furniture symbols are not read. Starter furniture is an editable layout based on the room type and available space. Angled walls, open layouts, shadows, text and overlapping marks can cause mistakes. **Trace rooms** is the manual route for these drawings.

## Try a project

Open the hosted app or the downloaded HTML file in a current browser. Choose **Willow Residence → New project** to start with a blank floor. On a phone, open the floor drawer for the room list and measurement controls.

1. Choose **Measure walls**. Enter lengths in order from a tape or laser meter. Each new wall defaults to a right turn. You can also enter a heading in degrees. For a first test enter 5, 3 and 5 metres, then close the room. Its area should be 15 m².
2. Select a wall and drag it parallel to its original position, or enter an exact offset. The inspector previews the affected areas. Rooms sharing the wall move together. Undo reverses the whole change.
3. Add windows, doors, furniture and dimensions. Select a room before moving it. Drag corner points to reshape its outline. Change a door into an open passage in its properties.
4. Open **3D view**. Orbit the model, raise the walls or double-click a room to enter. Use the on-screen arrows or WASD to walk. The camera button saves a clean PNG.
5. Under **Field notes**, attach photos and descriptions to rooms. To pick an exact location, use the pin tool on the floor plan. Export a site report with room measurements and photos.
6. Under **Estimate**, add flooring, wall paint, trim, fixtures, labor or custom items. Assign a line to the project, a floor or a room. Adjust the waste allowance, package coverage, price and tax. Export CSV or print to PDF.

![Furnished 3D view of the same floor](docs/dollhouse.png)

## Files and privacy

Project data lives in the current browser's IndexedDB. Sitefold sends no projects, photos or usage events to a server. During a paired Live scan session, accepted room geometry and names go directly to the peer. Keep invitations and scans private. The hosted edition caches its application files after the first visit. The portable HTML embeds the runtime, training kernel, icons, styles and font.

Use **Export → Project backup** or Ctrl/⌘ S regularly. The `.sitefold` file is plain JSON and includes the photos, underlay, estimate, site address and client details. Treat it as private. Importing makes a new copy. Clearing site data, changing origins or using private browsing can remove access to local projects. Browser storage for local files varies. If another tab changes a project, keep a backup of your edits before reloading.

| Output | Where to find it |
| --- | --- |
| Editable project | Export → Project backup |
| Single room scan | Room capture (LiDAR capture in the browser) → Review room → Save scan |
| Source scans for a floor | Room capture (LiDAR capture in the browser) → Align room scans → Save scans |
| 2D floor plan | Export → SVG, PNG or printable floor plans |
| Textured drawing | Export → Finish plan · SVG |
| Layered 2D CAD drawing | Export → Current floor · DXF |
| Multi-storey spaces, walls, slabs, openings, fixtures and stairs | Export → All spaces · IFC |
| 3D snapshot | Camera in the dollhouse, building or walkthrough |
| Inspection notes and measurements | Export → Site report → Print / PDF |
| Cost estimate | Estimate → Export CSV or Print / PDF |

![Estimate with scoped line items, measured quantities and editable rates](docs/estimate.png)

## CAD exchange

DXF uses millimetres for geometry, with labels in your selected units. It includes wall centrelines cut at openings, door swings, windows, simplified furniture footprints, room names, areas and dimensions. [IFC4](docs/bim.md) uses metres and includes spaces, quantities, physical elements and hosted openings. Floor elevations start at zero and follow the measured or entered rise. The fallback is the tallest room on the storey or 2.7 m for an empty floor. Plan images and field photos stay out of both CAD files.

## Measurement assumptions

- Coordinates use metres internally. The alternate ruler displays decimal feet. Each quote line keeps its own billing unit. Currency selection changes the denomination without performing an exchange.
- Measurements come from live camera tracking, scaled photo reconstructions, native RoomPlan scans, imported Sitefold scans, supplied dimensions or a calibrated drawing. The browser cannot start a live RoomPlan session. Sitefold cannot measure a room from a single photo, connect to Bluetooth meters or sync through a cloud service.
- Room polygons define the area. Wall thickness in the drawing is a visual aid. Changing room width or depth scales one outline. Use the wall tool for coordinated changes to adjacent rooms.
- The 3D building uses the same floor order and estimated storey heights as IFC. Walking stays on one storey. You can choose a different storey to explore it.
- A door placed once on a shared wall affects the finish area on both sides. Wall paint estimates deduct 2.1 m high doors and passages and 1.2 m high windows, capped at ceiling height. Room heights are editable.
- The example rates are illustrative. Verify measurements, quantities, prices and tax settings before ordering. Use the plans for planning and communication.
- The walkthrough requires WebGL 2. A furnished isometric view is available if WebGL fails. Camera availability depends on the device, browser and permissions. Image import also works without camera access.

## Develop

Use Node.js 22 or later with npm. From the project directory run

```sh
npm ci
npm run dev
```

Open [the local editor](http://127.0.0.1:5173). To verify and build a release run

```sh
npm test
npm run build
npm run test:browser
npm run bench
```

Browser checks use an installed Chrome via Playwright Core and a temporary browser profile. Set `CHROME_CHANNEL` for another installed Chromium channel, such as `msedge`. The offline test starts an ephemeral loopback server and shuts it down before reloading the editor.

Serve `dist/` on HTTPS or localhost for the hosted edition. Use `dist/Sitefold.html` for a single-file copy. A first load over HTTPS enables the hosted offline cache. The development server intentionally skips service worker registration. The upstream repository deploys the tested build to GitHub Pages on pushes to main. Forks can serve the same directory on any static host.

## Contributing

Small reproductions with synthetic room measurements are especially useful. Avoid including real client photos, plans or addresses in issues. Run the tests relevant to the change and use `npm run format` before submitting a patch.

The project model and geometry live in `src/model.js` and `src/geometry.js`. The SVG editor, photo tracing, measured walls, 3D scene, reports and estimate share that model. Tests use Node's built-in test runner. The [improvement log](docs/iterations.md) includes test conditions and performance measurements.

Sitefold is an independent implementation. Original code is [MIT licensed](LICENSE). See [third-party notices](THIRD_PARTY.txt) for bundled libraries, icons and the Inter font.
