# Room video, scale marker and suggestions

Open **Camera room** and choose a local MOV or MP4 in Files. A 4–120 second clip, up to 2 GB, covers one room. Walk sideways while keeping the main lens and zoom fixed. Include the floor, adjoining corners and ceiling from multiple positions. Hold the phone steady as you walk. Bright, textured surfaces and overlapping views help the solver recover camera motion. Panning from a fixed spot gives too little baseline.

Sitefold reads the video locally, applies its orientation and takes up to 64 keyframes spanning the clip. Image detail and similarity checks discard blurry or near-duplicate frames. The existing camera-pose, stereo-depth and room-outline pipeline receives the resulting frames. Cuts, moving people, large mirrors, glass, plain walls and fast movement can prevent a reconstruction. The original video stays in Files and the temporary frames are cleared with the capture session. [AVFoundation frame extraction](https://developer.apple.com/documentation/avfoundation/avassetimagegenerator/image(at:))

## Set the scale

Share the printable marker from **Camera room**. Print at actual size, measure the check line and use the print only if it measures 150 mm. Keep a single copy flat and stationary. Capture it fully visible from at least three positions, within about 1.5 m, as part of the room capture. For video, keep it in view as you move across several keyframes. This procedure works with imported video and with the room photo workflow.

The scanner recognizes the marker payload and uses calibrated camera rays to triangulate the four corners. It requires translated viewpoints, agreement among the reconstructed sides and diagonals, and small ray-to-corner residuals before offering marker scale. Measure a wall from corner to corner if the marker is missing, too small, inconsistently reconstructed or printed at the wrong size. A manually measured wall takes precedence in review. Check another wall against an independent measurement before using the plan for dimensional work. [Vision barcode observations](https://developer.apple.com/documentation/vision/vnbarcodeobservation)

## Review the suggestions

Opening suggestions require a rectangular span aligned with a fitted wall across at least three viewpoints, reconstructed surface evidence on both sides, and either a visually consistent category or stereo evidence of a recess. Floor-adjacent spans are door candidates. Raised spans are window candidates. The plan carries the opening width and location along the wall.

Furniture suggestions use in-room 3D surface clusters to estimate a footprint. The image classifier must agree on a plausible category from several translated views. The current categories are chair, sofa, table, bed and wardrobe. Occlusion, sparse texture, wall contact and confusing backgrounds can hide or truncate a footprint. The display numbers each candidate on the plan and initially leaves every suggestion excluded. Check the dimensions and select each candidate you want to add. Suggestions are exported as low-confidence observations. Recognition uses the system Vision framework on device. [Vision image classification](https://developer.apple.com/documentation/vision/vnclassifyimagerequest)

## Checks

`IndoorMovieCheck.swift` encodes 64 rendered room views as an H.264 movie, decodes keyframes and passes them through the same review solver as a user clip. The check supplies a 5.2 m wall reference after fitting the shape, then checks the other wall lengths against the synthetic room. It exercises a sequence of held frames. It does not simulate rolling shutter, motion blur or real handheld exposure changes.

`RecognitionCheck.swift` exercises the portable evidence rules with known-scale markers, deceptive rectangles and measured furniture clusters. `RecognitionMovieCheck.swift` generates local H.264 MOV and MP4 fixtures, then checks oriented frame decoding, coverage through the end of the clip and rejection of a static movie. The existing interior fixture tests the same room solver with synthetic RGB stills. Evaluate printed marker scale, opening recall, furniture category accuracy and processing time on a representative physical room before relying on them.
