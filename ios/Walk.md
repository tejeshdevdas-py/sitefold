# Camera walkthrough

Choose **Camera room → Walk the whole floor** on an iPhone or iPad with ARKit world tracking. Set the floor once. Walk inside a room and scan each wall from more than one angle. The map shows stronger observations in green and weak coverage in amber. Blank areas have no mapped tile samples. Amber wall segments need additional views. Fill gaps before saving.

Select **Save room** at the doorway, then enter the next room to collect its outline in the same camera session. You can also mark both jambs on a supported wall. A sustained camera crossing through that marked opening saves the completed room automatically. Use **Discard segment** to clear the active room and continue from a better vantage point.

When a completed outline revisits a saved room, Sitefold checks the shape, spatial proximity and repeated visual landmarks. A supported small correction can adjust intervening rooms and the live camera frame. The first matched room anchors the correction. Review the saved floor and undo the last room or alignment if it needs another pass. The editor receives all saved rooms in a shared metric frame. A session supports up to 12 rooms on one level.

The floor map describes observation quality. Verify important dimensions on site. If tracking ends, review rooms already saved during the capture. Missing ceilings use 2.70 m.

## Replay

Run the algorithm replay with a host Swift toolchain.

```sh
swiftc -O ios/Sitefold/WalkRegistration.swift ios/Tests/WalkCheck.swift -o /tmp/sitefold-walk
/tmp/sitefold-walk
```

The replay covers rotated rooms, a revisit with a bad feature observation, false revisits, partial capture, overlap rejection, undo, uncertainty, origin rebasing and a marked-doorway crossing. Physical capture still needs an ARKit-capable device.
