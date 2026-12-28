# Measure a room without LiDAR

Open **Room capture → Scan with camera** in the [iPhone or iPad app](README.md#install-from-source) on iOS or iPadOS 17 or later. Each scan creates an editable room. Neither method requires a network connection, depth sensor, external computer or Python during use. Choose locally stored images for offline import.

| Method | How it gets distances | Best use |
| --- | --- | --- |
| **Start live scan** | Rear camera and built-in motion sensors via [ARKit world tracking](https://developer.apple.com/documentation/arkit/understanding-world-tracking). A measured reference is optional. | Walking around the room now. |
| **Walk the whole floor** | Live tracking across rooms and [multiple levels](Storeys.md) with a shared origin. | A continuous session with up to 12 saved rooms. |
| **Photos or video** | Sitefold estimates poses and wall geometry from images. A known wall length or verified marker sets the scale. | [Room video](Recognition.md), a photo set from Files or Photos, or new photos taken in Sitefold. |

## Live room scan

1. Allow camera access. Aim down at a well-lit, textured section of the floor. Move sideways slowly to help the system locate it. Confirm the height shown is plausible and the target is on the floor, clear of furniture, then tap **Set floor**.
2. Keep the phone upright. Walk at least half a metre and continue around the room. Include some floor and ceiling, overlap views and look back at each corner from the other side. Stay inside this room. The small plan shows detected wall patches and your position. A closed outline and area appear when there is enough evidence.
3. For an automatic plan, leave **Auto** selected and tap **Build plan**. The solver tries to close a loop of observed walls around your camera path. It can handle straight angled walls and recesses. If tracking is lost or the floor estimate moves substantially, start a new scan.
4. For a missed wall, move closer and try again. Alternatively choose **Corners** and place the centre target at each floor corner in sequence. Tap **Mark corner** once per corner, including recesses. Leave out the repeated starting point. Three to 24 marks replace the entire automatic outline. Undo all corner marks to restore automatic fitting.
5. To measure a doorway, choose **Doors**. Mark the left and right jambs at floor level in pairs. Door marks snap to the same wall when you build the plan. Check the width and swing in the editor. An open doorway does not imply a missing wall. Windows and furniture can be added in the editor.

## Photos and video

- Use **Take room photos**, **Choose room photos** or **Choose from Files**. Move between exposures. Aim for 30–60 clear, overlapping views, including broad views of the floor and both walls meeting at each corner. Try a second loop with the camera tilted up. Keep the same lens and zoom. Avoid photographing a single wall from one position.
- Select 6–100 images in capture order. Files uses numeric filename order. The app prepares inputs at up to 1,600 pixels on the longest side and matches depth at up to 640 pixels. It keeps temporary images on device. [Sitefold’s camera solver](OriginalResolution.md) recovers the poses from pixels without Apple photogrammetry, LiDAR or motion data.
- Keep Sitefold in the foreground. In **Check measurements**, use the numbered diagram and the first calibrated camera marker to identify the reference wall. Enter its known inside length in metres. Photos alone cannot distinguish a room from an otherwise identical room at a different scale. The app hides absolute dimensions until you provide the reference.
- If an in-app photo set lacks coverage and has fewer than 100 images, Sitefold can reopen the camera with the existing set. Add overlapping views and try again. Cancelling discards the temporary photos. For a permanent copy, take photos in the system Camera app before importing them.
- Use [the review controls](Recognition.md) to check the scale marker and each suggested door, window or fixture. Suggestions stay out of the plan until selected.

### Try the example

Download and expand [Studio-Capture.zip](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.20.0/Studio-Capture.zip) in Files. Open **Scan with camera → Choose from Files**. Select the 64 numbered BMP images inside **indoor**. These synthetic views use textured surfaces to exercise the solver. Choose either long wall in the resulting diagram and enter **5.20 m**. The other dimension is 4.00 m and the ceiling is 2.80 m. The expected floor area is 20.80 m².

To inspect the generated plan directly, use **Import scans** and select **Studio.sitefold-room.json**. This file is separate from the images. Reconstruction receives the images alone.

## Check the scale

Use a long, unobstructed inside wall measured from corner to corner. A correction applies uniformly to the room, including detected height and door widths. A **Height override** is an independent absolute measurement. When no ceiling is verified the review shows a 2.70 m default.

Use **Check another wall** to compare a second measured length, preferably across the room or in a different direction. The comparison never rescales the plan. A disagreement larger than both 5 cm and 2% of that length blocks acceptance while the check is active. Verify wall numbers and units, then rescan if the difference persists. The wall fit residual describes how well observations agree with their fitted line. It cannot establish absolute accuracy.

After checking the outline and dimensions, tap **Use floor plan**. In the editor, choose a name, room type and destination, then **Add to floor**. **Undo** reverts the placement. To combine several independent scans, use **Save scan** on each one, import them together, then match their doors or select matching walls manually. The browser can import the same `*.sitefold-room.json` files under **LiDAR capture → Import scans**.

## How it works

The live scanner samples horizontal and vertical plane anchors and repeatedly tracked landmarks. The user chooses a stable horizontal surface as the floor. A short history of wall observations, camera motion and a height check limit the influence of unstable tracking. The image-only path uses [Sitefold calibration](Vision/Mapper.cpp), cross-view depth consistency, a floor fit supported by multiple viewpoints and a separate ceiling test. The internal normalization used before choosing a reference has no physical meaning.

The [wall solver](Vision/Room.cpp) finds vertical surfaces in the levelled points, combines nearby plane patches and refines line positions. It checks which finite wall segments can meet, then scores closed, non-crossing boundaries using observed length, fit residual and camera trajectory. Ambiguous or poorly supported outlines require another pass. A reference corrects a uniform scale error. It cannot compensate for a missed alcove, a wrong corner or uneven tracking drift.

Only the measurements, quality indicators and scale source enter the project. Sharing a plan or scan reveals the layout. A camera scan uses the existing metric scan schema with a `camera` field so that old RoomPlan files remain readable.

## Verification

The [camera room checks](../.github/workflows/rooms.yml) cover tilted floors, noisy measurements, occluders, missing walls, an angled bay, concave rooms, doorway alignment, scaling, validation and the Swift-to-editor handoff. The image test renders a synthetic room with obstacles and reconstructs it from the image files alone before applying one measured wall length.

Physical-device accuracy remains unverified. Low light, blank walls, glass, mirrors, moving people, large furniture and weak overlap can lead to missing or incorrectly located surfaces. Compare critical lengths and diagonals with independent measurements before relying on a plan for purchases or construction.
