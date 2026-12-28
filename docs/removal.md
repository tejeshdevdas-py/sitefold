# Furniture removal

Open **Project studio → Furniture removal** and upload one room photo or choose a photo from a Field note. The mask view shows selected objects in orange and protected openings in teal. Review each candidate, then use **Add to mask** or **Restore area** to adjust the outline. In brush mode, keyboard users can focus the image, move with the arrow keys, and paint with Enter or Space.

Select **Remove selected areas** to preview a reconstruction. Use **Original** and **Result** to compare. Download a PNG or save a JPEG copy as a new Field note in the selected room. The working photo has a maximum edge of 1,600 pixels. Notes and downloads use the existing project and share flows.

The browser estimates foreground silhouettes from color and shape and protects strongly framed openings. On iOS 17 and later, Sitefold can also use Apple's foreground instance masks and image classification to identify and label furniture. The masks and the estimated background stay on the device. Background reconstruction combines directional interpolation across visible edges with nearby texture samples. [Apple Vision foreground instance masks](https://developer.apple.com/documentation/vision/vngenerateforegroundinstancemaskrequest)

Review the masks before editing. Low contrast, crowded rooms and objects cut off by an image edge can need brush corrections. A single photo provides limited evidence about concealed details. Large or patterned areas may show texture discontinuities or softened boundaries in the reconstruction.

## Verification

`node --test tests/removal.test.js` covers automatic segmentation, architectural protection, missed detections, brush overrides, invalid native mask responses, and pixel comparisons between the reconstruction and a scene with known background.

Run `node scripts/removalBrowser.mjs` after building the portable app, or pass a path to a separate portable build. It checks mask review, invalid input and native fallback, comparison views, pixel-preserving PNG export outside the mask, and Field note export at desktop and mobile widths with networking disabled.
