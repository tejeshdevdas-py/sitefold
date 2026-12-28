# Scanning several levels

Start **Camera room → Walk the whole floor** and set the floor. Walk and save each room you want included. Open **Review scan**, check the outlines and alignment, then tap **Continue upstairs**. Keep the camera open and face textured surfaces as you move. When you reach the next floor, aim at a clear patch and tap **Set floor** when the reticle turns green. Sitefold accepts each next level 1.8–7 m above the one you just saved.

Repeat for additional levels, up to 12 saved rooms across the capture. To finish early, open the review and choose **Use saved rooms**. This option is also available after a tracking interruption. Unfinished rooms are excluded. If you need stairs in the plan, place them in the editor after importing.

Rooms share one horizontal origin. The existing `sitefold-lidar-floor` payload holds a flat `scans` array. If two or more levels have saved rooms, each scan includes a zero-based `storey` and an `elevation` in metres relative to the first level. Captures with one saved level use the existing format.

The portable `WalkCheck` replay covers a corrected downstairs camera frame, overlapping rooms on different levels, a stopped ascent, elevation validation and the shared room limit. Physical tracking needs an ARKit-capable device.
