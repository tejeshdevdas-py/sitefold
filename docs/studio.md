# Project studio

Open the project menu in the top left and choose **Project studio**. The browser, standalone HTML and native builds share the same project format. Use **Export → Project backup** to move an editable project to another device. Imported backups become independent copies.

## Try two sample buildings

- Import [Sitefold Example](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-Example.sitefold). Open **Drawings → Sections → North–south** and move the cut to 1.20 m. Compare the [stair section](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-Section.svg) and [matching IFC4 file](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Sitefold-Example.ifc). The upper floor sits 3.25 m above the lower floor.
- Import [Rowan House](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-House.sitefold). Choose **Digital twin → Show measured outlines**. Pick a room to walk from, then switch to **Measured model** to hide the virtual furnishings. [Rowan Twin](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Twin.splat) contains the exported surface samples. The standalone splat file has no registered plan. Use the project to see both together.

These examples use synthetic data. They exercise the software and have no surveyed building behind them.

## Capture and verify

- **Room capture → Scan with camera → Walk the whole floor** keeps a common camera frame. Confirm the floor, save rooms and review coverage. Returning to a known area can correct drift when the same landmarks and room geometry agree. Amber areas need more observations. The colors show support, not a calibrated error interval.
- **Review scan → Continue upstairs** saves a level. Set the next floor after arriving on it. Track up to 12 rooms across all levels in one session. Guidance and [limits](../ios/Storeys.md) apply. Keep the original capture before excluding any overlapping readings in building review. Each room can also be saved individually.
- **Choose room video** uses local MOV or MP4 files of 4–120 seconds. Photos and video require a known wall length or a verified 15 cm marker. Door, window and furniture candidates need review and start unchecked. See [recognition and marker printing](../ios/Recognition.md).
- **Verify** compares numbered walls with tape or laser readings. Save the CSV before closing the panel. Its identity includes the local project, floor, room and ordered corners. A newly imported project is a different copy. See [field checks](measurementCheck.md).

Capture and 1:1 AR are native features. Live tracking needs a compatible iPhone or iPad. A simulator and generated imagery cannot establish real room accuracy, marker performance, battery life or drift.

## Renovation

| Tool | Try it | What the result means |
| --- | --- | --- |
| Design | Enter “Move wall 2 out by 15 cm” or “Use walnut flooring”. Select **Preview change**. | A local English classifier recognizes a limited set of changes. Confirm the wall numbers, units and affected rooms before applying. Undo restores the previous layout. |
| Suggest layouts | Choose a budget and an allowance per fixture. | The choices compare furnished layouts using the specified allowance and remaining clearance. Fixed fixtures can block furnishing. Prices come from your inputs. |
| Compare partition moves | Select the shift distance. | Shared walls move as a group. The editor checks geometry and openings. The model contains no load or utility survey. |
| Preview in AR | On iOS, place the selected room on a tracked plane. | Compare the design and original on one anchor. Reposition if tracking drifts. [Placement instructions](../ios/ARPreview.md) |
| Sunlight | Set plan north, latitude, day and local solar hour. | Direct rays through windows use a 0.9 m sill and 1.2 m opening. The calculation uses the [NOAA solar declination equations](https://gml.noaa.gov/grad/solcalc/solareqns.PDF). Weather, trees, overhangs and reflected light are excluded. |
| Clearance | Change the clearance diameter and inspect the green regions. | The center of a circle fits in the shaded cells. Verify door swings, thresholds and usable widths separately. |
| Cut list | Choose a rectangular room and enter stock dimensions, saw width and price. | Compares eight straight layouts and reuses offcuts. Download the cutting CSV or add a fixed quantity to the estimate. Review waste, grout and breakage separately. |
| Forms | Adjust an arc, vault, arch or spiral stair. | An eligible curved wall can be applied as editable segments. The other shapes are GLB studies. [Form limits](forms.md) |
| Drawings | Switch between elevations and sections. | SVG drawings and the IFC export use the same physical building model. Verify the [inferred wall, opening, fixture and slab defaults](bim.md). |
| Digital twin | Open a fitted mesh or Gaussian file, or [train a model](training.md). | Learn from calibrated views and export a directional PLY. [Formats and limits](twin.md) |
| [Furniture removal](removal.md) | Open a room photo or choose **Clear plan furniture**. | Review masks or movable items before applying. Photo fills estimate hidden surfaces. |
| [Live scan](live-scan.md) | Pair with one other device. | Optional live wall previews are temporary. Each accepted scan arrives as a separate proposal. |
| [Assistant](assistant.md) | Ask about a room and follow up with a quantity or cost. | The plan supplies measurements and prices. Apply or discard proposed changes. |

## Site history and links

**Progress** stores up to 24 named layout visits per floor. Save the target before editing. Compare it with the current plan, another visit or an aligned project backup. Matching coverage counts the length of target wall runs within the chosen tolerance, counting shared edges once. New or missing wall lengths appear separately. A value of 100% says nothing about finishes, installation quality, invoices or elapsed labor. Independent scans may have different room IDs even when their walls coincide.

**Inspect** looks for narrow dark lines and warm patches in a local photograph. Shadows, joints and ordinary materials can trigger a flag. Check the image, add an observation, then place the pin accurately in Field notes. Only a saved observation attaches the photo to the project. This tool cannot diagnose cracks, leaks or structural safety.

**Links** connects rooms through shared walls, openings and matched stairs. Choose a destination to find a route with the fewest room transitions, subject to your minimum opening width. A window or uninterrupted partition cannot form a route. Furniture and step heights need separate review. Open related visits, note summaries and room, floor or finish estimate lines here. To edit floor spacing, enter the rise in metres or leave it blank to follow the tallest room.

## Share a site without a server

1. Save a visit under **Progress**. Under **Team**, select the visit and download a field copy.
2. Each contributor opens it via **Import backup**, adds scans or edits rooms and returns **Export my changes**.
3. On the original floor, choose **Open team changes**. Check new rooms, removals and changed finishes, openings and fixtures. Choose the local or incoming version for each conflict.
4. Use **Merge reviewed changes**. The editor checks overlaps and note positions. Undo reverses the batch. If the floor was moved or rotated, the base must still match under one rigid transform.

Field copies include the selected floor layout and dimensions. Change files contain room layouts, a contributor label and the base rooms. They omit project contacts, original camera metadata, photos, notes and the exterior. Keep the original scans if a recipient needs capture evidence. The last 200 applied file IDs are retained per floor. Share files through a channel you trust. For simultaneous capture, use [Live scan](live-scan.md) and check the intended pairing with the other person. Neither workflow verifies personal identities.
