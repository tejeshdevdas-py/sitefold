# Furniture removal

Open **Project studio → Furniture removal**.

## Plan furniture

Open **Clear plan furniture** and choose the selected room, current floor or all floors. Review the counts and furniture types, then select **Remove plan furniture**. Fixed fixtures, stairs, room geometry, openings, notes, photos and saved layouts stay intact. **Undo** restores all affected rooms together.

## Room photos

Upload one room photo or choose a photo from a Field note. The mask view shows selected objects in orange and protected openings in teal. Review each candidate, then use **Add to mask** or **Restore area** to adjust the outline. In brush mode, keyboard users can focus the image, move with the arrow keys, and paint with Enter or Space.

Select **Remove selected areas** to preview a reconstruction. Use **Original** and **Result** to compare. Download a PNG or save a JPEG copy as a new Field note in the selected room. The working photo has a maximum edge of 1,600 pixels. Notes and downloads use the existing project and share flows.

The browser estimates foreground silhouettes from color and shape and protects strongly framed openings. On iOS 17 and later, Sitefold can also use Apple's foreground instance masks and image classification to identify and label furniture. The masks and the estimated background stay on the device. Background reconstruction combines directional interpolation across visible edges with nearby texture samples. [Apple Vision foreground instance masks](https://developer.apple.com/documentation/vision/vngenerateforegroundinstancemaskrequest)

Review the masks before editing. Low contrast, crowded rooms and objects cut off by an image edge can need brush corrections. A single photo provides limited evidence about concealed details. Large or patterned areas may show texture discontinuities or softened boundaries in the reconstruction.

## Verification

`node --test tests/removal.test.js tests/removalPlan.test.js` covers photo segmentation and reconstruction, protected photo regions, and scope and fixed-fixture preservation for plans.

Run `node scripts/removalBrowser.mjs` after building the portable app, or pass a path to a separate portable build. It checks plan previews, apply and Undo, mask review, native fallback, comparison views, PNG export and Field note export at desktop and mobile widths with networking disabled.

Run `node scripts/removalSweep.mjs` to vary position, image noise and foreground contrast in 100 versions of one synthetic room. In this sweep, no tested interior pixels of the door or window entered the removal mask. At one eighth of the original furniture contrast, the mask covered 66.7% of furniture pixels. Real rooms may differ. Use the brush to check edges and faint objects.
