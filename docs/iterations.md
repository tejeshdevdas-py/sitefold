# Sitefold improvement log

The first 113 development and verification passes cover the original editor and offline fixes. [Version 0.2.0](#version-020) adds recognition, linked walls and CAD exchange. [Version 0.3.0](#version-030) adds multi-storey modelling, renovation comparisons and project review. A test with 128 varied floor plans counts as one pass. Each entry describes a change or an extra check and what was observed.

Checks used Node.js and headless Chrome. Phone sizes used touch emulation and camera tests used synthetic media. The local timing figures describe individual workloads on one machine. They vary with hardware, runtime and load. Run `npm test`, `npm run build`, `npm run test:browser` and `npm run bench` to check the release. Earlier measurements were taken during development. The snapping benchmark retains both implementations for a direct comparison.

## Plan capture

1. Reserved space below the drawing for the toolbar. The small-screen ruler was covered before. Bounding-box checks now show the whole fit view above the buttons at all four sizes.
2. Kept capture actions outside the scrolling fields. All seven trace buttons and the side panel fit the 320-pixel layout.
3. Kept validation messages visible below scrolling fields. An overlapping room raised a visible error inside the viewport in each layout.
4. Added clipboard image paste. A synthetic PNG pasted into the chooser opened the scale view.
5. Restricted imports to supported raster file types. A selected SVG was rejected by the file handler before image decoding.
6. Added a hard cap on the encoded image. A high-entropy 3000 × 2000 PNG yielded a 1920 × 1280 JPEG data URL below six million characters.
7. Removed the redundant full-resolution copy for quarter turns. Rotation swapped the sample aspect, and resetting restored the original.
8. Added bounds validation for calibration. Zero, negative, nonfinite, tiny and excessively large scales fail the geometry tests.
9. Rechecked completed rooms after a change of scale. A proposed 1600-unit reference was blocked for both metres and feet.
10. Rejected impossible paper dimensions even when two negative lengths produce a positive ratio. The correction button disabled for negative dimensions and produced an 11 to 8.5 image after correction.
11. Rejected nonfinite and folded paper anchors. Unit tests cover collapsed, reversed, crossed and nonfinite sets.
12. Added two-tap rectangles. Two opposite corners yielded the four expected corners and 36.0 m² in the sample. All four drag directions passed geometry tests.
13. Added point redo. Removing then restoring the second calibration point re-enabled tracing.
14. Added the keyboard redo shortcut. Ctrl+Shift+Z restored the fourth room corner and changing the path cleared stale redo data.
15. Displayed the closing wall length. The sample rectangle now showed all four dimension labels before saving.
16. Protected an unfinished trace during recalibration. The rotate and straighten actions were disabled and returning to tracing kept all four corners.
17. Separated closing the wizard from replacing the image. Discarding via Image returned to the file chooser in each layout.
18. Made the underlying form inert during discard confirmation. The browser reported the inert attribute and Keep editing preserved the trace.
19. Avoided duplicate automatic room names after removals. A test with Room 3 and ROOM 4 chose Room 5.
20. Applied the project room limit before import. A synthetic floor with 500 rooms rejected one more.
21. Unified the winding and unit conversion calculations with the editor. Clockwise metre coordinates, reversed input and feet-calibrated traces all passed the project reader.
22. Cached completed-room geometry separately from the active trace. The two-room browser run preserved both shared corners and correct areas while tracing an adjacent room.
23. Added desktop camera preview in browsers that expose the camera API. A synthetic video frame opened at the scale step and the test confirmed no microphone was requested.
24. Released the camera track on capture and on late permission. The mock track reached the ended state both after a photo and after canceling before access arrived.
25. Provided a route back to image import on denied camera permission. A simulated refusal showed a recoverable inline message.
26. Added keyboard point placement. A focused plan accepted two points from arrows and Enter without pointer events.
27. Added per-point keyboard adjustments. Moving the focused calibration handle by ten pixels changed its SVG coordinate.
28. Added a magnified view while adjusting a point. The browser displayed the loupe during the keyboard adjustment.
29. Added a zoom indicator. One zoom-in showed 140% and fitting the plan hid it again.
30. Filtered snap candidates by precomputed room extents. In a synthetic 500-room benchmark, 2,000 lookups gave identical points. Median time over five local runs fell from 70.4 to 2.4 ms for the lookup loop using the updated distance function. This measures only snapping, excluding index creation and rendering.

## Measured walls

31. Added sequential length entry with 90° turns. Three Enter presses for 4, 3 and 4 m yielded a 3 m closing wall and 12.0 m² preview in Chromium.
32. Preserved oblique edges and negative positions. Node measured a 135° wall within 0.00000001 m and verified that a reverse walk returns a clockwise polygon.
33. Supported concave outlines and blocked intersections. A six-sided L shape closed at 12 m². Tests rejected a crossing, a reversed segment and a closing wall through an edge.
34. Added bounds and unit checks. Node rejected non-finite, undersized and oversized dimensions and verified 12 ft by 10 ft as 120 ft².
35. Made backtracking editable. Chromium restored the previous 4 m, 180° wall, blocked a double-back and accepted an explicit final wall without a duplicate start point.
36. Checked responsive layout and dismissal. The dialog fit 320, 390 and 1440 px widths without horizontal scrolling and Escape invoked the close callback.
37. Isolated the sketch preview from the 3D minimap CSS after a full-app check found the preview covering the close action. Repeating the flow successfully saved a 12 m² room named Porch to the plan.

## Dollhouse and walkthrough

38. Reused the shadow map while moving the camera. Zooming now takes one render pass instead of two. Changing wall height still regenerates shadows.
39. Skipped duplicate resize notifications. Chrome recorded two initial passes instead of four, then zero passes at rest.
40. Packed vertex colors into normalized bytes. Tests verify one byte per channel and a color for every vertex in all 18 furniture models.
41. Reduced the number of segments in small rounded edges. The sample dropped from 70,306 to 51,490 visible triangles before the glazing changes.
42. Replaced solid glass boxes with two-sided panes in one mesh. The ten sample windows lost 100 unnecessary triangles.
43. Batched the 28 furniture contact shadows into one draw. The combined material preserves individual soft shadows under the tables and seating.
44. Combined the seven floor slabs. The main view now needs 13 draw calls instead of 55, and the shadow pass needs three instead of nine. Visible vertex attributes fell from 7,583,344 to 4,162,308 bytes across the geometry changes.
45. Cached room entry positions. Reselecting a room after moving restored its exact starting position. A local benchmark of 700 entries took 1 ms with caching versus 78 ms without.
46. Skipped distance calculations for walls outside the walker’s reach. All 25,000 sampled positions agreed with the original wall check. With furniture excluded, a local run took 16 ms versus 29 ms for the original.
47. Removed the argument-count limit from extent calculations. The unit test passed a set of 180,000 points and verified both dimensions.
48. Added keyboard orbit, zoom and reset. The arrow key visibly changed the camera image. After Home, no color channel in the central 830 × 460 crop differed from the original by more than four levels out of 255.
49. Added double-click entry from the dollhouse. A click pair on the sample’s main bedroom opened the walkthrough there.
50. Added PNG export without control overlays. Both dollhouse and walkthrough downloads decoded at 1200 × 780 with distinct filenames.
51. Drew the actual wall and window segments on the walkthrough map. The sample has 39 drawn segments and eight clear door or passage openings.
52. Returned focus to the scene after room selection. Holding W immediately after selecting the main bedroom moved the map marker.
53. Moved the room picker onto a second row in narrow views. At 360 pixels wide, the previously clipped Main Bedroom label now fits an approximately 187-pixel control.
54. Kept compact back and wall controls accessible by name. Chrome located both buttons by role and name with their visible text hidden.
55. Added recovery when a running canvas loses its WebGL context. A context-loss event switched the viewer to an isometric plan and left the back control usable.
56. Included plan furniture in the isometric fallback. Chrome verified the furnished SVG when WebGL could not start, and the room layouts remain visible.
57. Limited repeated detail on unusually wide items. Even 10,000-metre test inputs for sofas, wardrobes and dining sets produced fewer than 60,000 vertices per fixture.
58. Kept the camera out of tall solid furniture while allowing movement across rugs. The collision test covers a wardrobe rotated by 45 degrees and a refrigerator.
59. Scoped movement to the viewer and stopped movement when it loses focus. Arrow keys inside an active dialog left the walkthrough marker unchanged at all four integrated viewport sizes.
60. Reserved vertical space for the tool strip in short windows. At 844 × 390, the fully framed dollhouse now starts below the mode buttons, and the hint no longer covers the bottom corner.

## Estimates

61. Indexed project, floor and room scopes for each takeoff. The mixed-scope test returns 22, 18, 15 and 3 billable units on a two-floor plan.
62. Cached repeated measurements within a plan revision. A 13-run median for 500 copies of Willow's wall-paint line fell from 16.728 ms to 0.342 ms, with the same 626,698.13 total.
63. Reused room geometry across overlapping scopes and flat ceilings. A point-read counter recorded one read for floor, ceiling and repeated room requests. A new takeoff after resizing returned 19 m² instead of 22 m².
64. Added fallback scope names for unnamed levels and rooms. Node kept the valid quote at 190, then excluded both lines only when the floor was actually removed.
65. Added a net baseboard rule. The test plan needs 28.5 m of trim after doorways and open passages, compared with a 32 m perimeter.
66. Counted shared doors once for the whole floor while keeping them available from either room. Node found one door under each of four applicable scopes.
67. Added window counts with room-specific filtering. The test plan has one window, with none in the adjacent den.
68. Rounded orders for individual fixtures to whole units. A 5% spare allowance on one window yields two units.
69. Added full-box pricing with explicit coverage. A 22 m² floor with 10% waste and 2.4 m² boxes needs 11 boxes at 18.50 for a total of 203.50.
70. Corrected floating-point overordering at exact package boundaries. A 12 m² floor plus 10% takes six 2.2 m² boxes and seven 2.199 m² boxes.
71. Blocked zero-coverage package orders. Chromium disabled Save changes at zero and accepted 2.2, yielding 14 boxes for the Willow living room.
72. Switched quote aggregation to cents with one tax rounding. The 500-line test produced 50.01 after a half-cent tax. A second test excluded labor from tax and returned 81.09.
73. Tightened estimate import checks for invalid dates and duplicate or malformed identifiers. The malformed fixture produced three unique usable IDs, rejected the impossible issue date and left invalid scopes excluded.
74. Preserved measurement units and package units separately in CSV. Node found both m² and box on the same row, alongside quantity, rate and amount. Chromium downloaded the project-named CSV.
75. Added explicit labels for package quantities and plural manual units. Chromium displayed 14 boxes and 24 hours, with the same billing units after changing the plan ruler.
76. Added an editable duplication action. Chromium copied the item, coverage and price into a new draft and verified distinct IDs, then removed the copy with confirmation.
77. Made Escape restore the original numeric value. A browser edit changed the live total, and Escape returned it to the original amount.
78. Restored keyboard focus on dialog close. Saving a line returned active focus to its Edit button.
79. Isolated modal keystrokes. A window-level listener received neither Ctrl+Z nor the help shortcut from an open line editor.
80. Protected existing rates when switching currencies. Chromium kept $225.00 after cancel, then displayed €225.00 after explicit confirmation and €247.50 with 10% tax.
81. Deferred print-only markup until the browser requests it. Chromium found no hidden print table at startup, produced a real A4 PDF, showed five print rows and removed them after printing.
82. Included the taxable portion in the printed summary when labor is exempt. The inspected Willow print preview showed 3,735.12 taxable against a 5,055.12 subtotal.
83. Added filtering by item, scope or measurement for long quotes. Chromium narrowed 500 items to one, verified the full total was unchanged, and restored all 500 with Clear.
84. Kept filtered edits tied to the source line. Editing the single result for item 491 changed exactly that original item.
85. Coalesced typing into one history and persistence update. A 10-character browser input sequence issued no intermediate writes and exactly one on blur. The next field saved on idle.
86. Refined the compact form and line layout with box pricing enabled. Browser measurements found no horizontal overflow in either the editor or quote at 320, 390, 680, 1010 and 1440 px.
87. Added a synchronous flush for pending edits during reload. A regression check first reproduced a lost last note, then verified three consecutive immediate reloads preserved distinct values in Chromium. Navigation, undo, redo, inline rate edits and full-app PDF output also passed.

## Plan editing, exports and offline use

88. Changed the floor fit to leave clear space above the top dimension. The old 1280 × 720 layout hid the middle measurement under the toolbar. The new view showed all three upper measurements.
89. Reserved horizontal room for exterior dimensions on phones. The browser check fits the dimension labels inside the 390 px view.
90. Moved the room drawer trigger away from the toolbar on short screens. At 320 × 568 the selection controls were available.
91. Reduced row heights at laptop sizes. At 1280 × 720 the seven-room list, floor total and bottom actions fit the sidebar.
92. Moved the sample dining set out of the kitchen door swing. The floor plan and furnished 3D views show clearance at the opening.
93. Adjusted the bathroom door and label. The final plan keeps the label off the door arc.
94. Anchored the area calculation to the first point. Tests verified a 30 cm by 50 cm outline translated 100 million metres from the origin.
95. Replaced an allocation-heavy point-in-polygon operation with one crossing count. Tests cover interior labels, concave rooms and the sample outline.
96. Simplified shared opening projections. The diagonal clipping tests cover partial and reversed overlaps, along with disjoint segments.
97. Filtered wall-area deductions by owner bounds before intersecting wall segments. The median for 200 rooms and 400 openings dropped from 13.664 to 1.900 ms with 6,093 m² in both runs.
98. Avoided allocating a wall list and calculating a square root on every candidate during wall picking. The median for 120 queries on 200 rooms dropped from 7.010 to 0.731 ms. The sum of the distances was 67.269 m in both runs.
99. Normalized optional label fields through moves and resizes. A failed round-trip comparison exposed an extra undefined property. All 128 generated plans now return equal floor data and matching totals.
100. Chose automatic note locations from interior points using wall, object, label and pin distances. Five notes in a 5 × 3 m room cleared the label and earlier pins.
101. Added a mobile drawer dismissal control outside the drawer bounds. The touch-size browser check can close the panel and switch back from feet to metres.
102. Kept photo attachments out of the project list by indexing names separately. Reload and new-project checks retrieve the selected project from IndexedDB.
103. Remembered the last active project separately from its edit date. Reopening the browser after the backup test selected the imported project.
104. Added a visible backup path when local storage is unavailable. The test disabled IndexedDB at 320 px and found the download action.
105. Checked the stored revision before each write in a single transaction. In the two-tab test the second tab displayed a warning and the first tab's saved title remained after reload.
106. Delayed the 3D engine until the hosted app needs it. The initial script list excludes the scene module. In the measured build the editor modules together were under 370 kB before compression.
107. Included deferred modules in the offline cache. After the first online visit the test went offline, reloaded a subdirectory URL and opened both 3D and Estimate.
108. Included runtime license notices with the self-contained HTML. The browser workflow completed without any HTTP requests.
109. Separated drawing export from the active editor selection. The browser retrieved a standalone SVG with the room names and an actual 3,000-pixel-wide PNG of the furnished example.
110. Added a printable site summary with measurements from the project. The browser verified seven rows and generated a PDF from the report.
111. Added a reproducible check comparing full and indexed snapping across 2,000 points on 500 rooms. Coordinates match exactly. The release benchmark measured 57.426 ms and 2.014 ms respectively.
112. Tightened the hosted offline test after a Linux runner hit a disconnected reload. The check waits for worker activation and the cached document, shuts down the origin server and verifies that the worker serves both a reload and a fresh tab.
113. Made the newly activated worker take control of the first visit and added the worker code to the cache revision. The offline test also loads the deferred 3D view before the first reload.

## Version 0.2.0

114. Used the marked distance for local image analysis. The 10 m practice reference produced 36 m² and 24 m² rooms.
115. Added a contrast check and handled light lines on dark backgrounds. Synthetic drawings at 25, 50 and 100 pixels per metre yielded the same two rooms.
116. Aligned mildly tilted scans and mapped the detected vertices back onto the original drawing. A rotated test sheet retained both openings.
117. Recovered concave floor outlines by joining open cells. The L-shaped test room retained its six corners and 36 m² area.
118. Joined paired wall outlines. A test with two nested strokes returned one 24 m² room along their centre lines.
119. Cancelled dangling door leaves during outline extraction. A half-size copy of the practice sheet had lost one room. It now finds both.
120. Used stroke support to separate furniture marks from walls and retained short piers between doors. An exported, furnished Willow Residence PNG then yielded all seven rooms and 18 openings when imported through the browser.
121. Added a review step for suggested room names, room uses and openings. The browser test changes an opening into a passage, verifies the count and restores its original type.
122. Kept manual tracing available for drawings with no enclosed rooms. A blank upload left the calibrated manual path available.
123. Added optional layout suggestions with collision and doorway checks. The room objects, placements and hidden reference image survived the backup reader.
124. Bounded the rotation sample to 24,000 signed 16-bit values. The median for a 1600 × 1000 synthetic drawing with 24 rooms went from 24.260 to 20.831 ms in two local runs. These times cover the detector after decoding the image.
125. Linked incident wall segments across partial contacts. Moving the sample living room partition updates four rooms in one undoable edit.
126. Added exact offsets and proposed areas. The scanned rooms changed from 36 and 24 m² to 36.6 and 23.4 m² after a 10 cm move. Undo restored both original room objects.
127. Rejected wall collapse, overlap, stranded items and a T junction sweeping across a stationary room's opening. The wall tests confirm the original geometry is untouched on rejection.
128. Exported layered DXF drawings with native dimension entities. An independent ezdxf audit on the furnished example with an added measurement found 208 entities and required zero repairs.
129. Added IFC4 storeys and extruded spaces. IfcOpenShell schema and EXPRESS validation found zero errors on the test project. The tessellated volumes matched eight rooms, including a concave room and an elevated space above an empty storey.
130. Deferred loading the hosted CAD code and included it in the offline cache. The browser downloaded a DXF after the test server shut down.
131. Exercised the scan, furnishing, DXF and IFC downloads, and the 3D view from the portable HTML at desktop and phone widths without network requests.
132. Fixed a timing issue in the offline test after a release-tag run read the worker URL too early. The test now delays the worker response, polls its activation state synchronously and verifies the cached document, 3D and CAD code before shutting down the server.

## Version 0.3.0

133. Added stacked and exploded layouts for a whole building. Tests verify storey elevations and keep the original drawing coordinates when spreading floors apart.
134. Reused mesh buffers for equivalent floors with different identifiers and photos. The building tests check that cutaway state stays independent.
135. Added storey picking, isolation, camera fitting, screen labels and a PNG export. Chrome switched layouts, selected the ground floor, isolated it and downloaded an image.
136. Added duplication without photos, original plan images or field notes. Both furnished and empty copies passed the project reader with new object IDs.
137. Matched floors at nine bounding-box anchors and added precise offsets. Translation tests cover the original drawing, label, note, dimension endpoints and saved comparison.
138. Allowed floor reordering and overlay of the floor below. Browser tests verified the new order, undid the move and undid the copy.
139. Added six finishes, plan styles and textured SVG export. The browser checked material definitions in the file and changed a guest room to walnut.
140. Grouped quantities across floors by finish. Changing the study material updated its quantity and retained the other rooms' quantities through backup and import.
141. Added one saved reference layout per floor. Snapshot tests verify it excludes photos, notes and nested copies, while restoring retains live notes and refuses to orphan any.
142. Matched layout objects by ID and split changed wall spans. Comparison tests cover coincident boundaries, removed rooms and independently edited measurements.
143. Compared project totals at current rates, including waste, package rounding and tax. Missing scopes withhold totals. Chrome checked the two-storey example's $8.86 decrease at its illustrative rates.
144. Added project review for placement, door swings, wall alignment, opening junctions and connectivity. A Chrome test followed the bathroom sink conflict directly to the door inspector.
145. Added keyboard search, room focus and a draggable overview. Searching for the guest room switches to the correct storey and selects that room.
146. Deferred comparison, review and whole-building code. With the local server stopped, the hosted browser test opened all three views along with CAD export, the original 3D view and estimates.

## Version 0.4.0

147. Added native iPhone and iPad capture with a device capability check, explicit camera permission and a new RoomPlan session per attempt. A physical room scan remains a separate hardware check.
148. Converted processed RoomPlan geometry into a metric scan without camera imagery. Swift generated a 90° rotated synthetic room and the JavaScript importer recovered its 15 m² area, 2.6 m height, door position and sofa heading.
149. Accepted concave floor polygons and reconstructed single closed wall loops with gaps of at most 6 cm. Tests reject ambiguous corners and disconnected rooms.
150. Applied the same rigid transformation to the outline, openings and furniture. Rotation tests cover 25 angles using both floor polygons and wall endpoints.
151. Projected openings onto nearby parallel walls and checked furniture footprints against concave edges. Tests include overlapping openings, a narrow notch and invalid object data.
152. Added room review with confidence markers, wall lengths, measurement units and import filters. The sample flags a chair. Removing furniture also removes its warning.
153. Added portable scan files and native sharing. Chrome saved and reopened a named JSON scan, rejected malformed and oversized files and validated project backups after placement.
154. Kept independent room scans separate until positioned by the user. Browser checks cover current-floor placement, new floors and new projects, including undo and redo.
155. Changed save feedback to show pending writes immediately. The scan test reloads the project after redo and compares the stored room and identifiers.
156. Cached the LiDAR review module for offline use. The browser test closes the local server before opening the scanner interface and viewing the sample.

## Version 0.5.0

157. Added connected capture on a single AR session, retaining completed rooms on interruption and checking the processed structure before export. Physical tracking remains a field test.
158. Preserved the original single-room file and added a versioned floor envelope. Swift generated two rotated rooms separated by a 12 cm partition. The JavaScript importer retained 30 m² and a single shared door.
159. Added a bounded search for compatible door and passage placements. Four independent scans in non-adjacent file order assembled a 66 m² example with all 13 fixtures and seven distinct openings.
160. Aligned opposing walls in a tracked frame. Tests cover a 12-room corridor, a repeated footprint, distant scans and preservation of offsets across a partition.
161. Fixed a floating-point corner intersection error by checking both signed distances independently. A half-degree sweep through 720 angles preserved a shared wall and passed project reload checks.
162. Tested full loop closure in three input orders, width tolerances, conflicting secondary passages and window junctions. The same opening recorded on both sides is counted once.
163. Added alternate layouts and numbered wall pairing. Chrome required confirmation for indistinguishable doors and rejected an excessive slide before accepting a corrected match.
164. Verified placement against an existing floor without changing its prior rooms, notes or opening identifiers. Undo removes the entire merge. Redo and reload retained the measurements.
165. Verified import of independent scans, export and re-import of a batch, and offline review of the four-room example. The mobile bridge test also saved the original readings when one of three synthetic rooms failed validation.

## Version 0.6.0

166. Preserved stair measurements from RoomPlan, normalized the long axis and retained stairs on unfurnished imports. Scanned ascent remains unconfirmed until checked on the plan.
167. Tested placing, reversing, resizing, rotating and assigning stairs on desktop and phone layouts. Confirmed arrows and connection roles survived project backup.
168. Registered each upper level to its neighbour with rigid rotation and translation. Checked multi-shaft consensus, conflicting arrows, missing connections and symmetrical footprints.
169. Swept 720 independent orientations of a three-floor fixture. After saving and reopening, 28,800 corresponding corners on the upper floors remained aligned and both stair flights were present.
170. Added stack and overlay previews with alternate placements. Tested Juniper House in an independent project. Undo restores the original survey positions and Redo restores all three levels.
171. Cut slots in upper slabs and coverings, added treads and rails at the corresponding rise, then ray-tested the openings. Rejected overlapping slots and flights crossing a concave room boundary.
172. Reloaded binary glTF models with and without flat covers. Checked the physical elevations and both stair flights after exporting from an isolated floor in exploded view.
173. Shared repeated fixture meshes and indexed identical vertices. The Juniper House GLB shrank from 7,819,672 to 1,410,660 bytes with 92,726 rendered triangles. The compact model passed Khronos glTF validation with zero errors and zero warnings.
174. Imported two synthetic LiDAR surveys into separate storeys on a 390 px viewport. The editor required a placement choice for the central staircase before the merge. Verified undo, redo and a roofed GLB export.

## Version 0.7.0

175. Derived a building frame from measured walls and storey heights so photo registration preserves the plan coordinates.
176. Detected wall corners, eaves and roof silhouettes on reduced images. Checked the detector against 64 synthetic cases with varied perspective, colour, noise and occlusion.
177. Matched elevations by visible openings, aspect ratio and optional filename hints. Added a confirmation step for uncertain matches.
178. Added draggable and keyboard-adjustable control points and perspective correction for walls, gables and roof slopes.
179. Fitted flat, gable and hip roofs to upper floor boundaries. Exercised different ridge directions and rotated plans.
180. Projected imagery onto exterior wall panels and retained the interior openings. Added independent roof and texture visibility.
181. Preserved fitted surfaces through project backups and reloads. Tested removal, undo and redo.
182. Imported four shuffled elevations on a simulated LiDAR floor at 390 px width. Verified recovery from a bad file and unchanged survey data.
183. Checked GLB privacy defaults. The plain export has no images. The textured Alder House export has eight embedded JPEGs and 67,450 rendered triangles. Khronos glTF validation returned zero errors and zero warnings.
184. Bundled the synthetic Alder House example with the standalone editor and cached the exterior workflow for offline use.

## Version 0.8.0

185. Recovered poses and sparse geometry from original, unposed images with grouped camera intrinsics.
186. Added CPU stereo pair selection, rectification, bidirectional matching and depth consensus.
187. Registered wall planes to measured footprints and checked alternative orientations against apertures.
188. Refined ground height using window edges when a ground plane is missing. In the test scene this reduced the vertical offset from about 14 cm to about 1 cm.
189. Fused metric depths with a bounded signed distance field and filtered disconnected silhouette fragments.
190. Selected visible views for each triangle and packed the fitted patches into a texture atlas.
191. Added the local desktop engine, batch merge, per-job isolation and progress reporting.
192. Added the wall overlay, offset adjustments, ambiguity review and mesh exchange format.
193. Checked mesh import on phone and desktop layouts and compared the interior against the original after merging.
194. Verified textured and neutral GLB downloads, offline reloading, roof visibility and exploded floors.
195. Rendered forty test photographs at two heights, withheld camera poses and checked 8,516 surface locations independently. The synthetic example includes a cross gable, a dormer and a cantilevered balcony.

## Version 0.9.0

196. Added local photo selection and RealityKit reconstruction on supported iPhones and iPads.
197. Added live area capture, camera feedback and device-specific shot limits on version 18 and later.
198. Kept photo preparation and model conversion off the UI thread, with progress, cancellation and temporary file cleanup.
199. Converted USDZ transforms, triangle strips and mirrored meshes while preserving per-corner texture seams.
200. Packed colour textures into a JPEG atlas and added local texture lookup for USDZ material paths.
201. Added a bounded, single-use transfer from Swift to the bundled editor and tested cancellation across chunk boundaries.
202. Bundled the alignment worker in the offline editor. It estimates gravity, scale, rotation and translation from the surface and measured plans.
203. Checked candidate orientations against openings and detected uncertain ground height and partial coverage.
204. Cropped distant geometry and ground triangles after registration and preserved exterior texture coordinates.
205. Applied clear matches in one undoable edit and required review for ambiguous or incomplete fits.
206. Preserved native photo counts and alignment measurements across backup and reload.
207. Added an iPad app playground containing the scanner, reconstruction code and complete editor.
208. Tested the offline editor against a simulated capture with a rotated and scaled mesh, including cancellation, undo and a second result requiring confirmation.
209. Checked the synthetic Rowan House handoff at phone and tablet widths. Its measured floors remained unchanged and the single textured GLB contained the shell, roof, furnishings and stairs.
210. Added a four-room USDZ fixture and native conversion and WebKit checks. Physical-device reconstruction accuracy remains unverified.
211. Flagged incomplete photo stitching for review and added startup cleanup for interrupted captures.
212. Retained a failed wall fit in memory for ten minutes so the plan can be corrected without taking another set of photos.
213. Added image import from Files and instructions for trying the 40-view example without copying photos to the system library.

## Version 0.10.0

214. Separated camera calibration from surface generation on supported iOS and iPadOS 26 devices.
215. Registered overlapping camera groups using a consensus of common positions and rotations.
216. Scaled calibration to each original pixel grid and rectified optical distortion in strips.
217. Ranked stereo neighbours by image overlap, baseline and direction.
218. Added Metal depth matching with overlapping tiles and full-size final samples.
219. Used cross-view depth consistency and image ownership to reduce unsupported and duplicated surfaces.
220. Subdivided at surface changes and stitched adjacent patches around narrow ridges and dormers.
221. Stored depth maps on disk and added a free-space check before matching.
222. Preserved original-size textures and detailed geometry in separate local model archives.
223. Added a lighter alignment preview and preserved the original metric transformation and later adjustments.
224. Streamed the detailed exterior into the measured interior GLB with optional colour images.
225. Added external glTF buffers for models beyond the GLB byte limit.
226. Added model storage management and a preview-only export when an archive is absent.
227. Added calibration, stereo, fusion, texture privacy, multi-buffer export and synthetic Rowan House checks.
228. Saved the alignment preview alongside each detailed model to allow later refitting without reprocessing the original photos.
229. Matched ground and roof trimming, exposed-wall clearance and review adjustments between preview and full-size exports.
230. Tested a 48 MP depth map and a 40-view textured building export through the same editor alignment and native export code.
231. Interpolated small gaps between consistent depth measurements and checked that a wider occlusion remains open.

## Version 0.11.0

232. Replaced the exterior camera solver with an independent C++17 library shared by the iOS app and iPad playground.
233. Added a rear-camera viewfinder with manual exposures and orientation correction on iOS and iPadOS 17.
234. Added Compact reconstruction and selected it by default below 6 GB of memory.
235. Detected and matched image features across rotations, scale changes and nonadjacent photos.
236. Estimated focal length and relative motion from image pairs while checking for planar scenes and rotation without translation.
237. Tracked landmarks across photos and recovered new camera positions by resection.
238. Refined lens parameters, camera poses and 3D points together and retried ambiguous initial pairs.
239. Corrected radial distortion at the chosen resolution and passed calibrated depth ranges into stereo.
240. Reported camera reprojection error separately from the wall alignment gap.
241. Tested shuffled cameras with two lenses, missing observations, false matches and cancellation.
242. Added a reconstruction from the 40 synthetic Rowan photos with reference camera poses withheld until scoring.

## Version 0.12.0

243. Added an interior camera scanner for iPhones and iPads without LiDAR.
244. Confirmed the floor from a stable horizontal surface before recording wall observations.
245. Tracked sparse features, wall patches, ceiling candidates and the camera path in metres.
246. Fitted closed room boundaries from finite wall segments, including angled and concave rooms.
247. Added a live outline, guided floor corners and doorway marks.
248. Added a separate photos-only path using local pose estimation, stereo and multi-view surface checks.
249. Required a measured reference wall before reporting real dimensions for an unscaled set of images.
250. Added a second-wall comparison and distinguished entered, detected and default ceiling heights.
251. Preserved camera measurement provenance in scans, project backups and the editor review.
252. Tested incomplete rooms, conflicting walls, noisy surfaces, a tilted floor and an indoor image sequence without supplied poses.

## Version 0.20.0

The [decision log](decisions20.tsv) records the release experiments. Three proposed designs were scored on compatibility and undo, continuous tracking, model reuse, and offline verification. The local review selected the third proposal. Claude Fable 5.2 also selected it, breaking a tie with the second proposal in favor of explicit undo and testable loop closure. The editor keeps one accepted metric plan, checks incoming data and remembers applied change IDs. Claude Opus 5.6 reviewed the design and a later test summary. A field accuracy study remains open.

253. Kept room landmarks and coverage in a shared walk, with reversible alignment on a recognized return.
254. Separated confirmed levels while retaining one camera origin and measured floor spacing.
255. Added individual room recovery and a full original download for conflicting walks.
256. Required consistent viewpoints for suggested openings and furniture, and tested grid-boundary effects.
257. Added a printable scale marker and retained the wall-length alternative for images and video.
258. Added MOV and MP4 frame extraction and a synthetic indoor movie regression.
259. Added an independent wall measurement diagram, discrepancy statistics and CSV exchange.
260. Exported physical IFC elements, modeled hosted voids and labeled assumptions.
261. Added elevation and section sheets with a movable cutting line and SVG download.
262. Added a checked curved-wall edit and separate arch, vault and stair studies.
263. Sampled fitted texture meshes into Gaussian views and added import, export, orbit and walk controls.
264. Added clearance and sunlight estimates, partition alternatives and budgeted furnishing previews.
265. Compared rectangular stock layouts and connected the selected quantity to the estimate.
266. Added a limited local design command classifier with a preview before any plan edit.
267. Added a native AR room overlay and before-and-after placement.
268. Connected inspection photo candidates to reviewed observations and private notes.
269. Added dated plan visits and wall comparisons with partial shared runs counted once.
270. Linked rooms, stairs, estimate lines, visits and notes with room-to-room route queries.
271. Added field copies, explicit conflict choices and validation after floor realignment.
272. Exercised camera handoff, field review and downloads offline at phone and desktop sizes.

See the [studio guide](studio.md) for what each tool measures and the limitations of synthetic checks.

## Version 0.21.0

273. Stored calibrated camera transforms next to the retained native reconstruction photos.
274. Implemented an offline C++ Gaussian rasterizer with reverse-mode gradients and an Adam optimizer.
275. Added splitting, pruning, held-out view scores, local checkpoints and resume.
276. Displayed directional color and preserved first-order spherical harmonics through PLY export.
277. Checked numerical derivatives and fitted two synthetic scenes with independent reference views.
278. Detected furniture in local photos and added editable masks with protected openings.
279. Reconstructed masked areas and saved a separate PNG or field observation.
280. Cleared movable plan objects by room, floor or project with one undo.
281. Paired two nearby native devices or browsers over a local network.
282. Shared opt-in provisional wall previews and delivered completed room scans for review.
283. Answered follow-up questions about quantities, rates, notes, measurements and site visits.
284. Constrained native language interpretation to read-only intents and checked project references.
285. Previewed plan edits, notes and estimate changes before confirmation.
286. Exercised offline camera, browser, training, review and transfer workflows with synthetic inputs.
