# Sitefold

Turn a drawing into an editable floor plan, walk through it in 3D, attach site photos and price the work. Sitefold runs locally in a browser. It includes a furnished example and works without an account or API keys.

**[Open Sitefold](https://tejeshdevdas-py.github.io/sitefold/)** · [Download the standalone app](https://github.com/tejeshdevdas-py/sitefold/releases/latest/download/Sitefold.html) · [Source releases](https://github.com/tejeshdevdas-py/sitefold/releases) · [Improvement log](docs/iterations.md) · [MIT license](LICENSE)

![Sitefold showing an editable seven-room floor plan](docs/floor-plan.png)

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

Project data lives in the current browser's IndexedDB. Sitefold sends no projects, photos or usage events to a server. The hosted edition caches its application files after the first visit. The portable HTML embeds the runtime, icons, styles and font.

Use **Export → Project backup** or Ctrl/⌘ S regularly. The `.sitefold` file is plain JSON and includes the photos, underlay, estimate, site address and client details. Treat it as private. Importing makes a new copy. Clearing site data, changing origins or using private browsing can remove access to local projects. Browser storage for local files varies. If another tab changes a project, keep a backup of your edits before reloading.

| Output | Where to find it |
| --- | --- |
| Editable project | Export → Project backup |
| 2D floor plan | Export → SVG, PNG or printable floor plans |
| Layered 2D CAD drawing | Export → Current floor · DXF |
| Multi-storey room volumes | Export → All spaces · IFC |
| 3D snapshot | Camera in the dollhouse or walkthrough |
| Inspection notes and measurements | Export → Site report → Print / PDF |
| Cost estimate | Estimate → Export CSV or Print / PDF |

![Estimate with scoped line items, measured quantities and editable rates](docs/estimate.png)

## CAD exchange

DXF uses millimetres for geometry, with labels in your selected units. It includes wall centrelines cut at openings, door swings, windows, simplified furniture footprints, room names, areas and dimensions. IFC4 uses metres and represents rooms as extruded spaces with quantities. Floor elevations start at zero and follow the floor list, advancing by the tallest room on each storey or 2.7 m for an empty floor. Individual building elements such as walls, doors and furniture are outside the IFC model. Neither CAD file includes the plan image or field photos.

## Measurement assumptions

- Coordinates use metres internally. The alternate ruler displays decimal feet. Each quote line keeps its own billing unit. Currency selection changes the denomination without performing an exchange.
- Measurements come from supplied dimensions or a calibrated drawing. Sitefold includes no LiDAR room scan, automatic survey from an ordinary room photo, Bluetooth meter connection or cloud sync.
- Room polygons define the area. Wall thickness in the drawing is a visual aid. Changing room width or depth scales one outline. Use the wall tool for coordinated changes to adjacent rooms.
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
