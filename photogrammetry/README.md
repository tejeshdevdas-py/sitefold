# Local photogrammetry

On iPhone or iPad, follow the [native guide](../ios/README.md#add-a-photographic-exterior) to reconstruct photos and fit them to your measured floor plan entirely on the device. You can skip the computer setup below.

This optional desktop engine reconstructs an exterior from overlapping, unposed photographs on the CPU and aligns it with the measured building. The [web editor](https://tejeshdevdas-py.github.io/sitefold/) and the iOS editor can inspect, merge and export its results.

![Measured room outlines over the recovered mesh](../docs/mesh-alignment.png)

## Start on a computer

1. Download [Sitefold-Desktop.zip](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.20.0/Sitefold-Desktop.zip) and extract it to a writable folder. Use a 64-bit Python installation. The tested configuration uses Python 3.14 on Windows x64. Availability on other platforms depends on binary packages for PyCOLMAP, OpenCV, pillow-heif and the other [dependencies](requirements.txt).
2. In the extracted Sitefold folder, run `python start_sitefold.py`. Use `python3` if that is the Python command on your system. For a source checkout, first run `npm ci` and `npm run build` from the repository root.
3. The first run downloads dependencies into a local `.venv`. The app then opens at [127.0.0.1](http://127.0.0.1:8765/). Keep the terminal open. Run the same command to return to the editor. To use another port, add `--port 8766`. Each port has its own browser storage.
4. Save **Export → Project backup** from the editor with your aligned floors. Transfer the .sitefold file to the computer and choose **Project menu → Import backup** in the desktop editor. Check floor heights, wall directions and stair alignment. Desktop, web and iOS projects do not sync automatically.
5. Choose **Project menu → Photogrammetry → Choose photo set**. Select the overlapping views, choose a detail level and press **Reconstruct and align**. Draft is useful for checking coverage. Standard uses more features and finer depth maps. Fine requires more memory. Detail also depends on the span of the building and available evidence.
6. Orbit the model and switch **Measured walls** on and off. Check the entrance, at least two corners, window levels, projections and roof. Choose an alternate orientation when offered. Adjust offsets in centimetres if needed. The initial median gap refers to matched wall points before offsets and shell clearance. It is not a measurement of absolute accuracy.
7. Choose **Merge with interior**. The mesh replaces the current exterior. Undo restores the previous one. Save a new **Project backup** to transfer the whole model. To transfer just the exterior, choose **Save mesh with textures**, then **Photogrammetry → Import mesh** in the same measured project. The mesh follows the original survey coordinates. Reconstruct again if the floor layout changes materially.
8. For one model in metres, choose **Export → 3D building · GLB**. Enable **Embed exterior photos** for the texture atlas. The default export contains plain geometry. Hide the roof to inspect the top floor. The height cut follows the top ceiling and can slice details on split-level buildings. Exploded and isolated views hide the continuous shell.

Use Ctrl+C to stop the server. With the dependencies installed, processing runs offline. The browser sends the selected photos and a geometry-only copy of the floors to a worker on the same computer. The service listens only on 127.0.0.1, checks the host, origin and a session token, and accepts one job at a time. Temporary input and intermediate files are cleaned up when processing ends. Force-quitting the computer or process can leave temporary files behind. Project backups and .sfmesh files retain a JPEG atlas. Review the textures for sensitive content before distributing these or a textured GLB.

## Capture for depth

- Supply 6–120 JPEG, HEIC/HEIF, PNG, WebP or TIFF images. In the desktop picker each image is limited to 48 MB, the set to 1.5 GB. Maximum decoded size is 85 megapixels per photo. Aim for 30–60 clear, well-lit views around a single house with roughly 70–80% overlap.
- Move between exposures to create parallax. Keep the camera roughly upright. Change height and viewing direction, include oblique corner shots, and connect ground views to elevated roof views through intermediate images. A panorama from a single spot cannot establish depth.
- Photograph both sides of dormers, the underside and front of balconies, changes of pitch and recessed surfaces. Include visible ground, doors and windows to help establish height. Similar sides can be disambiguated by naming a few clear images with front, right, back or left.
- Automatic alignment needs a common footprint, at least two approximately perpendicular wall directions and an opposing pair. Dense reconstruction can follow irregular rooflines. The automatic wall fit can fail on curved envelopes, partial surveys or large differences between indoor and exterior dimensions.
- Glass, sky, repetitive siding, plain walls, moving subjects and foliage can leave gaps or stray surfaces. Terrain and nearby objects can appear in the mesh. Thin railings and eaves can soften. The output is a textured triangle mesh. Dormers and balconies remain part of that surface rather than separate editable CAD elements. Hidden surfaces and watertight topology are not guaranteed. Verify dimensions independently.

## Automatic batch merge

After setup, use the Python executable in the environment. On Windows this is `.venv/Scripts/python.exe`. On macOS or Linux use `.venv/bin/python`. The following commands assume that environment is active.

```sh
python -m photogrammetry build --photos ./views --project Interior.sitefold --quality standard --output Complete.sitefold
python -m photogrammetry build --photos ./views --project Interior.sitefold --quality fine --output Exterior.sfmesh
```

Choose one output per run. A .sitefold file contains the measured project with the aligned mesh already attached. The command refuses to overwrite an existing output. Review any warnings in the terminal and reopen **Photogrammetry** to inspect the fit. Supported photos in the specified folder are processed nonrecursively.

## How reconstruction works

1. Apply image orientation, group camera intrinsics by lens information, detect and match SIFT features, estimate camera poses and optimize a sparse 3D scene with [PyCOLMAP](https://colmap.github.io/pycolmap/pycolmap.html).
2. Estimate vertical direction from camera rotations and wall planes. Fit the wall envelope to the actual floor contours, compare the projected apertures against the photographs and estimate a similarity transform into survey metres. Return a review warning for ambiguous fits.
3. Choose neighbouring cameras by shared tracks and baseline. Rectify each pair, match disparity in both directions with [OpenCV stereo](https://docs.opencv.org/4.x/d2/d85/classcv_1_1StereoSGBM.html) and reject inconsistent depths.
4. Fuse camera-depth maps in a bounded truncated signed distance field. Extract triangles with marching cubes, filter unsupported fragments and simplify. The renderer needs a small clearance outside the measured wall cores. Near the footprint, the output skin is pushed outward to approximately 8 cm from the wall centreline where necessary.
5. Select visible cameras using surface normals and depth buffers. Pack referenced patches into one 4096 px JPEG atlas, with per-corner texture coordinates to preserve seams. The interior plan stays in its measured coordinates.

## Reproduce the synthetic test

The [capture set](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.20.0/Rowan-Capture.zip) contains a clean interior and 40 procedurally rendered photographs from two orbits. The generator and checker use known surfaces. Camera poses, dimensions of roof details and reference triangles are withheld from the reconstruction.

From a built source checkout with Python dependencies installed, run the following in a new test directory under the repository. The browser test requires Chrome.

```sh
python -m unittest discover -s photogrammetry -t .
python photogrammetry/example.py ./sample
node scripts/photogrammetry.mjs ./sample
python photogrammetry/check_example.py ./sample/recovered.sfmesh
```

The checker measures distances from 8,516 sample locations to recovered triangles. A point close to a triangle counts as covered. This one-way check cannot detect all extra geometry or measure real property accuracy. Results vary with reconstruction quality, detector scheduling and platform.
