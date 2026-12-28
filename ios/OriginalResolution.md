# Original-resolution reconstruction

**Photogrammetry → Reconstruct on device → Original resolution** uses the original image grid for stereo and stores detailed geometry separately from the interactive preview. It runs locally on compatible iPhones and iPads with iOS or iPadOS 26, RealityKit photogrammetry support and Metal. The app checks support at runtime. Build from source using a toolchain with the iOS 26 SDK. See the [installation guide](README.md#install-from-source).

This mode is experimental. The camera, memory use, sustained GPU performance and real-building accuracy need physical-device testing. Sitefold cannot recover a hidden or untextured roof by increasing the output resolution.

## Capture a building

1. Open a measured project, merge adjacent rooms and align storeys by their stairs. Verify the heights and exterior wall positions.
2. Walk a connected route around the building, moving between exposures. Aim for 70–80% overlap. Connect the sides at corners. Include a lower band with the ground, windows and doors, then higher angles showing the roof. Supply clear views of ridges, valleys, dormer cheeks and the sides and undersides of balconies. Each visible patch needs multiple distinct viewpoints.
3. Choose **Original resolution** and select 6–400 photographs from **Photos** or **Files** in capture order. Use contiguous filenames when importing a sequence. Substantial overlap is essential between successive groups in a long set. For indoor or nearby structures, live area capture on supported devices has a separate, smaller shot limit.
4. Keep Sitefold open while it calibrates, prepares full-size images, matches stereo views and fuses surfaces. Use locally stored originals for offline capture. Connecting power is advisable. Cancellation discards the in-progress job and leaves the previous project intact.
5. Check the fitted entrance, orientation, ground line and roof levels. A unique high-confidence match opens in the 3D view automatically. Uncertain fits require confirmation. **Undo** restores the previous model. When the fit fails, check room placement and heights and use **Retry alignment** within ten minutes.
6. On the capture device, select **Export GLB → Use full detail**. Keep the top of the mesh enabled to include the roof. Confirm **Embed exterior photos** only if you intend to share full image textures. Use **Export full detail** and save a copy to Files.

## What is saved

| Item | Location and use |
| --- | --- |
| Detailed model | App storage on the capture device. Contains indexed surface patches with calibrated UV coordinates and full-size JPEG colour textures. |
| Editor preview | A smaller mesh and a 3072-pixel texture atlas derived from the same depth maps. The portable project and `.sfmesh` exports include this representation. |
| Detailed 3D export | A GLB with the measured interior and the detailed exterior. If its total length exceeds the GLB 32-bit file limit, the output is a folder containing `Building.gltf` and external binary parts. Save and transfer that folder as a unit. |
| Working data | Temporary calibration images, original copies, luma and depth files are removed after the job. The app checks abandoned capture directories at next launch. |

A backup is enough to edit the plan elsewhere. For full detail on another device, export the combined 3D model before deleting anything. If a detailed model is missing, the export panel explicitly offers only the preview. The full-detail option defaults on when that model is available. The texture option defaults off. **A textured detailed export can reveal the entire source view**, including surroundings outside visible triangles. The JPEG writer omits original filenames and EXIF metadata. Preview textures also contain sensitive imagery.

The detailed archive remains on device after a fit is rejected, a project is changed or an edit is undone. Choose **Reconstruct on device → Manage detailed models → Fit to this project** to fit it to a new or corrected floor plan without reconstructing the photos again. Match the model number in the review to the stored model. Delete only after saving any required exports. Deletion leaves the project preview intact. The archive is excluded from automatic backup.

## Storage and scale

Each selected image can contain up to 64 million pixels with a maximum side of 16,384 pixels. Files imported through the file picker can be up to 64 MiB apiece. The solver rejects an original that it cannot decode at its calibrated size. It never falls back to **Quick** without your selection.

After calibration the app checks for approximately seven bytes per active source pixel plus 256 MiB of free space. A set of forty 12 MP images needs about 3.63 GB available at this step. This is a minimum working estimate. Original copies already occupy space by then. Detailed geometry, JPEGs and temporary export files can require more. Larger surfaces, photo counts and noisy depth estimates increase processing time and storage. The active set can still exceed available memory. Use smaller overlapping captures if resources are limited.

## How reconstruction works

- **Calibration.** RealityKit receives upright calibration copies up to the device limit or 4096 pixels per side. Sitefold requests [camera poses](https://developer.apple.com/documentation/realitykit/photogrammetrysession/request/poses) and a [sparse point cloud](https://developer.apple.com/documentation/realitykit/photogrammetrysession/request/pointcloud). Each solved pose maps to its original image URL. The app scales the [intrinsics](https://developer.apple.com/documentation/realitykit/photogrammetrysession/pose/intrinsics) to the original pixel grid and rectifies lens distortion when calibration is available. It rejects missing calibration. Shared cameras register overlapping batches with a rotation, translation and uniform scale. Inconsistent batches stop processing.
- **Depth.** Sitefold selects up to three neighbouring cameras by projected overlap and parallax. Metal searches inverse depth across scales with overlapping 512-pixel tiles. It rechecks local contrast and cross-view correlation at the original resolution and refines the best hypotheses between depth samples. The solver rejects textureless or poorly supported pixels. A CPU implementation supports deterministic development tests.
- **Fusion.** Cross-view reprojection tests reject inconsistent depths, weight compatible measurements and select source views. Short gaps of up to eight missing pixels between similar depths can be interpolated. Adaptive subdivision keeps detail near edges while larger triangles span smooth regions. Each patch has a source image and UV coordinates. Partial visibility, glass, repeated patterns, dense foliage and weak lighting can leave holes or noise. A watertight solid or survey-grade dimensions are not guaranteed.
- **Alignment.** The worker fits a preview to the measured plans. Both exports use the same world transformation, ground and roof cuts, exterior wall clearance and review adjustments. The exporter streams detailed geometry from disk. Only the measured interior must fit the 32 MB editor transfer limit.

**Quick** remains available on supported devices from OS 17. It requests Apple's [reduced-detail mesh](https://developer.apple.com/documentation/realitykit/photogrammetrysession/request/detail). Original resolution does not request that mesh.

## Verification

The [native checks](../.github/workflows/detail.yml) cover projection math, distortion correction, overlapping camera groups, stereo at tile boundaries, depth fusion, texture handling and the GLB and glTF writers. The Rowan regression processes six original 1152 × 900 photos from the public synthetic [Rowan capture](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.9.0/Rowan-Capture.zip) on the CPU and the full 40-photo orbit on Metal when available. It uses known camera matrices to test stereo independently of RealityKit camera estimation. The full run sends the resulting preview through the editor’s alignment code and uses the fitted transform and measured interior to export a textured GLB. A simulator cannot establish camera or GPU accuracy on physical hardware.

On a Metal host the checks also run three synthetic 8064 × 6048 images through stereo. This checks one complete 48 MP depth map with two known surface depths. It does not measure the memory or battery required to reconstruct a whole building.

For a field check, save the original measurements and compare wall lengths, eaves, ridge positions, setbacks and an identifiable dormer against the fitted export. Repeat with a partial orbit, review any ambiguity and record the hardware, image count, elapsed time and storage. Check the full-detail file separately from the interactive preview.
