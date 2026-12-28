# Train a Gaussian twin offline

Open **Project studio → Digital twin → Train splats**. Select **Practice cabin** and press **Start training**. The first run fits a model to eleven small synthetic images. Compare the twelfth view with the prediction, then choose **View trained twin**. Drag to orbit. Download **.ply** to keep directional color, or **.splat** for a smaller file with static base colors. See the [viewer guide](twin.md).

## Use your own photos

- **Native iPhone or iPad.** Reconstruct an exterior in [Photogrammetry](../ios/OriginalResolution.md) and merge it into the measured project. Train with **Project reconstruction** on the same device. The native app reads rectified photos and their camera calibration from the detailed archive. The fitted project surface supplies the starting positions and colors. At least three usable cameras must remain. Older archives lack calibration, so reconstruct again from the original photos.
- **Any edition.** Choose **Calibrated photos (.sftrain)** and open [Rowan House](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan.sftrain) or the smaller [cabin](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Cabin.sftrain). Select **Balanced** for the Rowan example. The set already contains camera poses and surface seeds. Imported models keep their own coordinates. Measured outlines are available on a registered project reconstruction whose dimensions still match.

The result lives separately from room measurements, the original mesh and the project backup. A trained view can include floating fragments, blurred edges and invented detail in poorly observed areas. Check measurements on the plan or against the site.

The native project option projects the starting surface into each camera view. It uses the estimated silhouette to mask sky and ground in the training copy. Check the reference preview for missed edges or a halo around the roof. Sparse surfaces, trees or a poor camera alignment can distort the mask. The score includes this masked background. Imported `.sftrain` images are used as supplied.

## Pick a budget

| Preset | Photo long edge | Initial splats, up to | Maximum splats | Steps |
| --- | ---: | ---: | ---: | ---: |
| Compact | 192 px | 4,500 | 8,000 | 180 |
| Balanced | 352 px | 12,000 | 22,000 | 500 |
| Detail | 640 px | 32,000 | 60,000 | 1,400 |

Use Compact first on phones. Detail takes more memory and can heat the device. These limits apply to learning the Gaussian representation. The stored source images and original-resolution polygon export remain independent. Steps increase to at least the number of views for larger sets.

Keep the training screen open. **Pause** saves the current model, optimizer moments, refinement scores and step in local IndexedDB. Automatic checkpoints run during training. Returning to the same reconstruction and alignment, or selecting the same file and preset, offers **Resume training** or **Open saved result**. **Delete saved run** removes this checkpoint. The app attempts to pause when hidden, but a system interruption can lose work since the last completed save. Export a PLY before clearing site data or replacing the app. A checkpoint can persist independently of its source project.

## What the numbers mean

The last 15% of the views, rounded down with a minimum of one, are held out of the optimizer. The two images show the first held-out camera. The score is the peak signal-to-noise ratio in dB, computed as `-10 log10(mean RGB squared error)` for normalized colors across all held-out views. Higher is better for the same set. The initial mesh, texture atlas or pose solve may use all photos, so this score measures fitting progress and cannot establish survey accuracy or performance on an unseen building.

In the synthetic Rowan test, the known geometry provided 12,000 coarse surface seeds. The sky and ground were normalized to the renderer background. The example places six distributed cameras at the end of the file. The Balanced run used 34 training views and 500 updates at 352 × 275. Mean held-out error fell from 0.009406 to 0.002372, or 20.27 to 26.25 dB. The exported model contained 21,140 Gaussians. Fine brick texture remained soft. The run used desktop Chromium offline.

[Compare initial, learned and reference views](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Training.png) · [Open the trained PLY](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Trained.ply) · [Inspect per-view measurements](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Metrics.json)

## Training format

A `.sftrain` file is local UTF-8 JSON, up to 64 MiB. It has four fields.

| Field | Contents |
| --- | --- |
| `format` | `"sitefold-training"` |
| `version` | `1` |
| `points` | 1–60,000 rows of `[x,y,z,scale,r,g,b]`. Use a positive standard deviation in world units and RGB in 0–255. |
| `views` | 3–400 records containing `width`, `height`, `pose` and `src`. Use a rectified local JPEG data URL, up to 4096 pixels per side. |

The 16 numbers of `pose` are `fx, fy, cx, cy` in original pixels, the XYZ camera center, then three XYZ unit vectors for the camera's right, down and forward axes in world coordinates. Pixel centers start at (0, 0). Use a right-handed orthonormal basis. All cameras and points use the same coordinate system.

## Implementation and reproduction

Sitefold uses an independent C++17 implementation of [3D Gaussian splatting](https://arxiv.org/abs/2308.04079). A local worker runs the WebAssembly kernel on the CPU. It projects anisotropic covariances, depth-sorts and composites splats, then differentiates RGB loss through the projection and transmittance. Adam updates centers, three log scales, quaternions, opacity logits, RGB and degree-one spherical harmonics. High-gradient splats split along the longest axis. Low-opacity splats are pruned. The frame cache is limited to 24 MiB. The full model and optimizer need additional memory.

No external runtime or trained weights are downloaded. The default build embeds the checked-in kernel. To rebuild it from source, install Zig 0.14.1 on PATH or set `ZIG` to its executable, then run `npm run build:trainer`. CI compares the compiled bytes. The browser test requires Chrome.

```sh
npm ci
npm run build
node --test tests/splatKernel.test.js tests/splatTraining.test.js tests/trainingInputs.test.js
node scripts/training.mjs
node scripts/rowanTraining.mjs Rowan.sftrain rowan-report standard
```

The last command takes the downloadable example. To regenerate that fixture from [Rowan-Capture.zip](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Capture.zip), use the repository's photogrammetry dependencies and run `python photogrammetry/rowan_training.py Rowan-Capture.zip Rowan.sftrain`. This optional fixture generator is separate from the on-device workflow.

## Check the archive workflow

Extract [the original Rowan photos](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Capture.zip) into a folder called `rowan`. Put [Rowan.sftrain](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan.sftrain) and [Rowan-Preview.sfmesh](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Preview.sfmesh) next to the extracted `Rowan-House.sitefold`. Run `node scripts/archiveTraining.mjs rowan compact preview.png` after building the editor. This check uses Chrome with networking disabled. It feeds the reconstructed surface, original photos and known synthetic camera poses through a simulated native bridge. On an iPhone the archive supplies the recovered camera poses.

With sky and ground visible, the first Compact fit stretched the roof toward the background. Masking the training copies reduced mean squared error on the same 12,677 interior building pixels in the first withheld view from 0.01752 to 0.00781. The test compares against an independent synthetic reference silhouette. Neither the camera solve nor physical-device performance is measured by this comparison. [See the masked reference and prediction](https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.21.0/Rowan-Archive-Training.png).
