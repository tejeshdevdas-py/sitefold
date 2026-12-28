# Physical IFC and building sheets

Sitefold exports the saved metric plan as an IFC4 building. The IFC contains the project, site, building, storeys, room spaces, and room quantities. It also contains physical walls, floor slabs, doors, windows, fixtures, and matched stair flights. Wall and slab openings carry explicit host relationships. Doors and windows fill the corresponding wall openings. Passages are unfilled openings.

## Geometry and defaults

Each physical IFC element carries a description and a `Sitefold_Assumptions` property set. Inspect `ModelAssumptions` for the inferred wall and slab thicknesses, opening dimensions, generated treads and fixture simplifications. Spaces with original camera context identify the experimental source and scale method.

| Geometry           | Source                                                                                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Plan coordinates   | Saved room outlines in metres. The IFC flips plan Y to use a right-handed coordinate system.                                                                                                                                                                                               |
| Storey elevations  | Levels start at zero and follow the saved floor order. An explicit storey rise sets the distance to the next level. Otherwise the tallest room sets the rise. Empty levels default to 2.70 m.                                                                                              |
| Walls              | 0.12 m thick, centered on saved room boundaries. Coincident runs share one wall, including partial overlaps at T junctions. The higher room determines the shared height. Right-angle branches can butt against an uninterrupted equal-height or taller wall. Other joins use square ends. |
| Doors and passages | The saved opening width and location set the footprint. Height is 2.10 m or the room height, whichever is lower.                                                                                                                                                                           |
| Windows            | The saved opening width and location set the footprint. The sill is 0.84 m and the head is 2.04 m, limited by the room height.                                                                                                                                                             |
| Floor slabs        | One 0.135 m slab per room, with the top flush to the storey datum. Matched stairs cut a shaft through the upper slab.                                                                                                                                                                      |
| Fixtures           | The saved footprint and rotation set the plan geometry. Catalog defaults supply the height. Fixtures have simplified solid bodies.                                                                                                                                                         |
| Stair flights      | Compatible aligned stair markers on consecutive floors set the footprint. The storey rise determines the flight height.                                                                                                                                                                    |

The export has stable IFC identifiers for the project, levels, rooms, and products across repeated exports. An inferred wall has an identifier based on its location and length. Moving an inferred wall or changing its length can create a new identifier. Site survey notes, images, and underlays stay out of the IFC.

## Building sheets

The elevations are orthographic views from the four plan directions. Plan north is the top of the plan. Near walls hide rear walls, with visible openings and setbacks shown at their model dimensions.

A section uses one horizontal cut position across all levels and shows the geometry the section plane intersects. East–west sections look north. North–south sections look west. Choose a direction and move the cut with the position slider. The small plan shows the cut line against the selected floor.

Download a standalone SVG to print or to open in a vector editor. The scale bar follows the current display units. Both the drawings and IFC use local plan coordinates. They describe the recorded plan and its model defaults. Roof construction, wall layers, material specifications, and surveyed site coordinates require separate documentation.

## Validation

Run `node --test tests/bim.test.js tests/cad.test.js` for the geometry and export checks. With IfcOpenShell installed for Python, run `node scripts/bim-check.mjs` to validate the IFC schema, relationships, and tessellated geometry. Pass a file path to that script to write the sample IFC for another viewer.
