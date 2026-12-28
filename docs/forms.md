# Work with measured room forms

1. Select a room and open **Project studio → Forms**.
2. Choose a form and adjust its measurements. The orange line marks the selected wall.
3. Drag to orbit. Scroll or pinch to zoom. With the preview focused, use the arrow keys to orbit and the plus and minus keys to zoom.
4. Choose **Download GLB** to save the current study. The file uses metres, with Y up, and keeps its position within the floor plan.
5. Choose **Save settings** to reuse the form's parameters. To use the settings on a different room, open that room, choose **Load settings**, and supply the saved file. The wall number refers to the current room.

## Choose a form

| Form | Measurements and controls |
| --- | --- |
| **Arc wall** | The wall endpoints fix the chord. Set the bow depth, bow direction, and thickness. The extrusion uses the measured ceiling height. |
| **Arched opening** | Select the wall and set the opening's center and width. A sill height of zero creates a passage. The jamb height and rise determine the crown. |
| **Barrel vault** | Select the wall parallel to the ridge. The circular profile spans the room and begins at the measured ceiling height. The shell follows the room outline. |
| **Spiral stair** | The fitted center provides a clear circular footprint. Set the diameter, rise, step count, turn, starting angle, and direction. The model contains treads and a center post. |

## Apply an arc wall to the plan

Choose **Apply to plan** to replace the straight wall with editable edges. The edges stay within 1 cm of the circular centerline. The plan retains the original wall endpoints and the openings on other sides of the room.

If the wall meets another room or contains an opening, choose a different wall. If the proposed outline overlaps another room or would leave fixtures or pins outside the room, change the bow direction or depth. The plan keeps the original outline when validation fails.

The arched opening, vault, and spiral stair are 3D studies. Their GLB files carry the form geometry and parameter values. The exported stair contains concept geometry for the treads and post.
