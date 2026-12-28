# On-device calibration and reconstruction

**Photogrammetry → Reconstruct on device** calibrates cameras from overlapping photographs, then fits the reconstructed building exterior to your floor plans. This works locally on iOS and iPadOS 17 or later with Metal. The app uses [AVFoundation](https://developer.apple.com/documentation/avfoundation/avcapturephotooutput) for taking photos. Sitefold solves the cameras and depth maps itself. The photo workflow has no dependency on Apple Object Capture, LiDAR, a network connection, Python or an external calibration service. See the [installation guide](README.md#install-from-source).

Choose **Compact** on older devices to keep the longest side of each image at or below 1,600 pixels. **Original resolution** matches the original pixel grid and keeps full-size textures. Both modes use the same camera solver. Sitefold starts in Compact below 6 GB of physical memory. You can change modes before each capture.

The camera, memory use, sustained GPU performance and real-building accuracy need physical-device testing. Hidden and untextured roof surfaces may remain incomplete.

## Capture a building

1. Open a measured project, merge adjacent rooms and align storeys by their stairs. Verify the heights and exterior wall positions.
2. Walk a connected route around the building, moving between exposures. Aim for 70–80% overlap. Connect the sides at corners. Include a lower band with the ground, windows and doors, then higher angles showing the roof. Supply clear views of ridges, valleys, dormer cheeks and the sides and undersides of balconies. Each visible patch needs multiple distinct viewpoints.
3. Select 6–400 photographs from **Photos** or **Files** in capture order. The file picker sorts names numerically. Alternatively choose **Take photos** and use **Take photo** for each frame. Tap **Finish and build** when done. Keep the camera upright, use the same lens and avoid changing zoom. Take views from two heights. Live originals are temporary and do not appear in your photo library.
4. Keep Sitefold open while it calibrates, prepares full-size images, matches stereo views and fuses surfaces. Use locally stored originals for offline capture. Connecting power is advisable. Cancellation discards the in-progress job and leaves the previous project intact.
5. Check the fitted entrance, orientation, ground line and roof levels. A unique high-confidence match opens in the 3D view automatically. Uncertain fits require confirmation. **Undo** restores the previous model. When the fit fails, check room placement and heights and use **Retry alignment** within ten minutes. Saved detailed models can also be fitted later.
6. On the capture device, select **Export GLB → Use detailed mesh**. Keep the top of the mesh enabled to include the roof. Confirm **Embed exterior photos** only if you intend to share full image textures. Use **Export detailed model** and save a copy to Files.

## What is saved

| Item | Location and use |
| --- | --- |
| Detailed model | App storage on the capture device. Contains indexed surface patches with calibrated UV coordinates and JPEG colour textures at the chosen working resolution. |
| Editor preview | A smaller mesh and a 3072-pixel texture atlas derived from the same depth maps. The portable project and `.sfmesh` exports include this representation. |
| Detailed 3D export | A GLB with the measured interior and the detailed exterior. If its total length exceeds the GLB 32-bit file limit, the output is a folder containing `Building.gltf` and external binary parts. Save and transfer that folder as a unit. |
| Working data | Temporary original copies, luma and depth files are removed after the job. The app checks abandoned capture directories at next launch. |

A backup is enough to edit the plan elsewhere. For full detail on another device, export the combined 3D model before deleting anything. If a detailed model is missing, the export panel explicitly offers only the preview. The full-detail option defaults on when that model is available. The texture option defaults off. **A textured detailed export can reveal the entire source view**, including surroundings outside visible triangles. The JPEG writer omits original filenames and EXIF metadata. Preview textures also contain sensitive imagery.

The detailed archive remains on device after a fit is rejected, a project is changed or an edit is undone. Choose **Reconstruct on device → Manage detailed models → Fit to this project** to fit it to a new or corrected floor plan without reconstructing the photos again. Match the model number in the review to the stored model. Delete only after saving any required exports. Deletion leaves the project preview intact. The archive is excluded from automatic backup.

## Storage and scale

Each selected image can contain up to 64 million pixels with a maximum side of 16,384 pixels. Files imported through the file picker can be up to 512 MiB apiece. The solver rejects an original that it cannot decode at its calibrated size. An Original resolution job will not silently downgrade to Compact.

After calibration the app checks for approximately seven bytes per active source pixel plus 256 MiB of free space. A set of forty 12 MP images needs about 3.63 GB available at this step. This is a minimum working estimate. Original copies already occupy space by then. Detailed geometry, JPEGs and temporary export files can require more. Larger surfaces, photo counts and noisy depth estimates increase processing time and storage. The active set can still exceed available memory. Use smaller overlapping captures if resources are limited.

## How reconstruction works

### Recovering camera motion

1. Sitefold applies the orientation tag and decodes one grayscale image at a time, at up to 1,600 pixels on its longest side. It finds distinctive points at several scales and computes rotation-normalized gradient descriptors. A small subset of descriptors ranks candidate neighbours, including nonadjacent images. Full matching checks for mutual agreement and ambiguity.
2. The [pair solver](Vision/Pair.cpp) rejects inconsistent correspondences with robust epipolar and planar fits. A pair with depth variation and parallax initializes the reconstruction. A 35 mm equivalent focal length in EXIF supplies a starting value when available. Photos without this tag can still calibrate from the image geometry.
3. [Incremental mapping](Vision/Mapper.cpp) tracks shared features, triangulates 3D points and estimates each additional camera from the 3D points it can see. It tries other starting pairs if the fit is weak. [Bundle adjustment](Vision/Bundle.cpp) refines the camera positions, rotations, feature points and shared lens parameters together. The model assumes a centred principal point and square pixels, with a focal length and one radial distortion coefficient per lens group. It does not estimate rolling shutter or a full laboratory lens model.
4. The solver rejects unstable estimates, filters individual bad views and requires a connected reconstruction with at least six cameras and half the input photos. It estimates vertical direction from upright image orientations. The wall fitter refines that direction and recovers scale from measured plans. A single flat wall, repeated windows, shots taken from one spot, extreme fisheye distortion or frequent changes of zoom may be impossible to calibrate reliably.

Photos with matching aspect ratios and focal length metadata share a lens group. Untagged photos with the same aspect ratio are treated as a single lens. Keep the same zoom throughout a capture. Near-identical viewpoints count only once toward the minimum of six views.

**Camera fit** is the root mean square distance in pixels between observed image features and their reconstructed projections, measured on the calibration images. Lower values indicate closer agreement. This statistic is separate from the median wall gap in centimetres. Neither is a guarantee of absolute dimensions.

### Building the surface

- **Depth.** Sitefold selects up to three neighbouring cameras by projected overlap and parallax. Metal searches inverse depth across scales with overlapping 512-pixel tiles. It rechecks local contrast and cross-view correlation at the original resolution and refines the best hypotheses between depth samples. The solver rejects textureless or poorly supported pixels. A CPU implementation supports deterministic development tests.
- **Fusion.** Cross-view reprojection tests reject inconsistent depths, weight compatible measurements and select source views. Short gaps of up to eight missing pixels between similar depths can be interpolated. Adaptive subdivision keeps detail near edges while larger triangles span smooth regions. Each patch has a source image and UV coordinates. Partial visibility, glass, repeated patterns, dense foliage and weak lighting can leave holes or noise. A watertight solid or survey-grade dimensions are not guaranteed.
- **Alignment.** The worker fits a preview to the measured plans. Both exports use the same world transformation, ground and roof cuts, exterior wall clearance and review adjustments. The exporter streams detailed geometry from disk. Only the measured interior must fit the 32 MB editor transfer limit.

## Verification

The [native checks](../.github/workflows/detail.yml) test feature matching, resistance to outliers, degenerate captures, lens correction, stereo at tile boundaries, depth fusion, texture handling and the GLB and glTF writers. They run the [Rowan capture](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.20.0/Rowan-Capture.zip) both with known cameras and with only the 40 synthetic photographs. For the unposed run the reference camera file is read after the solve to measure focal, position and rotation errors. The test passes the recovered cameras into the depth engine and uses the editor’s fitted orientation to export a textured two-storey GLB.

On a Metal host the checks also run three synthetic 8064 × 6048 images through stereo. This checks one complete 48 MP depth map with two known surface depths. It does not measure the memory or battery required to reconstruct a whole building.

### Real photographs

The following checks used the C++ camera library on Windows. The reference camera files and EXIF metadata were withheld during estimation. The tests used grayscale images scaled to 1,600 pixels wide, sorted by filename and assigned to a single lens group. Each call to `sf_append` received a focal length of zero. The library then ran `sf_estimate` and returned the cameras through `sf_camera`.

| Input | Views recovered | Reprojection RMS | RMS with shuffled files |
| --- | ---: | ---: | ---: |
| [Sceaux Castle, Pierre Moulon / openMVG](https://github.com/openMVG/ImageDataset_SceauxCastle) | 11 of 11 | 0.53 px | 0.52 px |
| [Terrace 2, ETH3D](https://www.eth3d.net/datasets) | 13 of 13 | 0.82 px | 0.82 px |

For the filename-ordered Terrace 2 run, the comparison used the reference cameras in `dslr_calibration_jpg/images.txt` after estimation. Both sets of camera poses were expressed relative to their first camera. One scale factor minimized the sum of squared position differences. Camera-centre RMS error was 0.50% of the maximum distance between reference cameras. Rotation RMS error was 0.16°. These results describe the two datasets on the test host. Physical iPhone and iPad performance remains unverified.

### Field check

For a field check, save the original measurements and compare wall lengths, eaves, ridge positions, setbacks and an identifiable dormer against the fitted export. Repeat with a partial orbit, review any ambiguity and record the hardware, image count, elapsed time and storage. Check the full-detail file separately from the interactive preview.
