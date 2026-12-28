# Renovation preview in AR

The iOS 17 app projects the selected room at 1:1 scale on iPhones and iPads that support ARKit world tracking. The preview uses the camera and builds the model on the device.

## Verify on a device

1. Select a room with a door, window, and furniture. If the floor has a saved layout, select a room that exists in both layouts.
2. Open **Project studio → Design → Preview in AR**. Allow camera access and aim the crosshair at a clear, textured area of floor. Move the device slowly until **Place room** becomes available.
3. Place the room and move the camera around it. Confirm that the room stays in place. Compare a known room or furniture width against the physical space.
4. Confirm that the doorway is open, the window has a sill and frame, and the furniture matches its plan position and angle. For a concave room, check the flooring follows the outline.
5. Adjust the rotation slider. With a saved layout, switch between **Current** and **Saved**. Confirm that either layout uses the same floor position and heading, including after rotation.
6. Tap **Reset placement**, aim at a different floor point, and place the room again. Close the preview and open it again from the editor. Check portrait and landscape layouts.
7. Turn off camera access in Settings and re-open the preview. Confirm that the app explains how to restore access and can return to the editor.

## Geometry and tracking

Room outlines, wall heights, opening widths, and furniture footprints use design dimensions. The preview uses representative furniture heights and the editor's standard door and window heights. A stair fixture displays its footprint. The app places the midpoint of the current room's bounding rectangle on a detected horizontal plane. The saved layout keeps its measured offset from that midpoint.

The floor anchor follows ARKit tracking. Alignment and precision depend on the selected placement point, floor detection, and the tracking conditions in the room. When ARKit provides no plane classification, the preview can use an unclassified horizontal plane below the camera.

## Portable geometry check

From the repository root, run the Swift payload and geometry assertions.

```sh
swiftc ios/Sitefold/RenovationPreview.swift ios/Tests/RenovationPreviewCheck.swift -o /tmp/renovation-preview-check
/tmp/renovation-preview-check
```
