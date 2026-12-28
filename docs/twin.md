# Digital twin reference

The Gaussian twin and measured model run in the browser or the local Sitefold document. The viewer reads local inputs and needs WebGL 2. Open files stay in the viewer session. Download a Gaussian file to reopen it later.

## Gaussian inputs

The project photo mesh uses triangle areas to place Gaussians on the fitted surface. It samples color from the baked photo atlas, uses the applied alignment transform, and flattens each Gaussian against the surface. The desktop preview uses up to 120,000 Gaussians. The touch preview uses up to 70,000. Areas missing from the source mesh stay missing. For a learned model, use [Train splats](training.md) with calibrated photos or a local native archive.

The viewer can open `.splat` files with 32-byte records and uncompressed binary little-endian Gaussian PLY files. Gaussian PLY files need position, opacity, three logarithmic scales, four rotation components, and the three direct-current spherical harmonic color values. Those three values give base color. For standard degree-one, two or three PLY files it also reads the first-order directional coefficients. Higher orders are discarded on import.

The import limit is 600,000 Gaussians and 160 MiB per file. The viewport draws projected anisotropic ellipses and composites them in back-to-front camera-space center depth order.

## Camera and measurement

**Orbit** supports drag, mouse wheel, pinch, and keyboard arrows. **Walk** supports drag to look, WASD, arrows, and on-screen movement buttons. Walk movement is free-view and can pass through geometry. For imported Gaussians, **Up axis** adjusts the displayed orientation. It leaves the source coordinates intact.

**Show measured outlines** and **Walk from room** are available for the fitted photo mesh and any twin trained from its native project archive when the plan dimensions still match the fit. Room outlines are projected from the selected floor and remain visible through the photo shell. Imported Gaussian files use their own coordinates.

**Measured model** opens a cutaway built from the selected floor's editable plan. **Hide virtual furnishings** hides the drawn furnishing and fixture objects in the cutaway. The measured walls, floors, openings, and stair geometry stay visible. Objects recorded in photo textures or Gaussian files remain part of those inputs.

## Gaussian downloads

Both download formats preserve Gaussian positions, scales, rotations, base color, and opacity. PLY includes degree-one spherical harmonics for directional models and direct-current coefficients for static models. The `.splat` export uses 8-bit color, opacity, and quantized rotations. The downloads contain the visible source's Gaussian data. Project room geometry and measurement overlays stay in the Sitefold project.

## Verification

Run the format and data tests with `node --test tests/twin.test.js`. Run the rendering check with `node scripts/twin.mjs path/to/Rowan-House.sitefold`. Omit the project argument to exercise local import and the measured model with Sitefold's built-in sample. Set `CHROME_CHANNEL=chrome` to use Chrome in place of Edge.
