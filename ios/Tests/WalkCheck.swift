import Foundation

@main
struct WalkCheck {
    static func main() {
        let roomA = box(width: 4, depth: 3)
        let rotation = WalkTransform(angle: 0.28,offset: WalkPoint(5.5, 0.35))
        let roomB = box(width: 3, depth: 2).map(rotation.point)
        let drift = WalkTransform(angle: 0.055,offset: WalkPoint(0.19, -0.12))
        let anchorFeatures = landmarks(for: roomA,startingAt: 10)

        var walk = WalkLedger<String>()
        check(walk.capture("A",observation: footprint(roomA,anchorFeatures),limit: 12) == .added,
              "The first room is recorded")
        check(walk.capture("B",observation: footprint(roomB,landmarks(for: roomB,startingAt: 100)),limit: 12) == .added,
              "An adjacent rotated room stays in the camera frame")
        let first = walk.rooms[0].polygon
        let second = walk.rooms[1].polygon
        let oldAngle = atan2(second[1].y-second[0].y,second[1].x-second[0].x)
        check(near(oldAngle, 0.28), "Room rotation is preserved before any loop correction")

        let revisited = roomA.map(drift.point)
        var driftedFeatures = anchorFeatures.mapValues {
            WalkLandmark(point: drift.point($0.point),height: $0.height)
        }
        driftedFeatures[10] = WalkLandmark(point: WalkPoint(3.2,2.1),height: 1.15)
        check(walk.capture("A again",observation: footprint(revisited,driftedFeatures),limit: 12) == .revisited(0),
              "A near loop survives one bad observation")
        check(walk.rooms.count == 2, "Revisits do not add duplicate rooms")
        check(walk.rooms[0].polygon == first, "A recognized anchor room keeps its placement")
        check(walkDistance(walk.rooms[1].polygon[0], second[0]) > 0.04, "An intervening room gets a bounded correction")
        check(zip(revisited.map(walk.cameraTransform.point), first).allSatisfy { walkDistance($0.0,$0.1) < 0.02 },
              "Future camera coordinates agree with the anchor room")
        check(walk.undo(), "The latest correction can be undone")
        check(walk.rooms[1].polygon == second && walk.cameraTransform == WalkTransform(),
              "Undo restores intervening room geometry and the live camera frame")

        let falseMatch = landmarks(for: revisited,startingAt: 200)
        check(walk.capture("similar room",observation: footprint(revisited,falseMatch),limit: 12) == .overlap,
              "Similar geometry without repeated tracking IDs cannot close a loop")
        let distant = WalkTransform(offset: WalkPoint(10,4))
        let detached = roomA.map(distant.point)
        check(walk.capture("distant room",observation: footprint(detached,anchorFeatures),limit: 12) == .added,
              "Repeated IDs at a distant congruent outline cannot close a loop")
        check(walk.undo(), "Undo can remove a newly recorded room")
        let half = box(width: 2, depth: 3)
        check(walk.capture("partial",observation: footprint(half,anchorFeatures,sides: [0.8,0.12,0.8,0.1]),limit: 12) == .partial,
              "A partial outline with unsupported walls does not enter the floor")
        check(walk.capture("partial but plausible",observation: footprint(half,anchorFeatures),limit: 12) == .overlap,
              "A small overlapping polygon cannot be mistaken for a complete revisit")
        check(walk.rooms.count == 2, "Rejected input leaves recorded geometry intact")

        var tight = WalkLedger<String>()
        check(tight.capture("anchor",observation: footprint(roomA,anchorFeatures),limit: 12) == .added,
              "The overlap replay records its anchor")
        let nearRoom = box(width: 2,depth: 2).map { $0 + WalkPoint(4.035,0.5) }
        check(tight.capture("neighbor",observation: footprint(nearRoom,[:]),limit: 12) == .added,
              "Separated room boundaries can be saved")
        let driftX = WalkPoint(0.41,0)
        let displacedFeatures = anchorFeatures.mapValues { WalkLandmark(point: $0.point + driftX,height: $0.height) }
        check(tight.capture("unsafe",observation: footprint(roomA.map { $0 + driftX },displacedFeatures),limit: 12) == .unsafeCorrection,
              "A proposed correction that creates wall overlap is rejected")
        check(tight.rooms[1].polygon == nearRoom && tight.cameraTransform == WalkTransform(),
              "Rejecting overlap rolls back all proposed room and camera changes")

        var coverage = WalkCoverage()
        coverage.record(WalkPoint(0.1,0.12),evidence: 0.22)
        coverage.record(WalkPoint(0.11,0.12),evidence: 0.95)
        check(near(coverage.confidence(near: WalkPoint(0.3,0.3)) ?? -1, 0.22),
              "Standing still does not improve a weak tile")
        coverage.record(WalkPoint(0.5,0.45),evidence: 0.88)
        check(near(coverage.confidence(near: WalkPoint(0.3,0.3)) ?? -1, 0.55),
              "Moving through the tile with new evidence improves coverage")
        check(coverage.confidence(near: WalkPoint(2,2)) == nil, "Unobserved tiles have no confidence")

        var rebase = WalkLedger<String>()
        let shifted = WalkPoint(24,-7)
        check(rebase.capture("first",observation: footprint(first.map { $0 + shifted },[:]),limit: 12) == .added,
              "A floor can start at any camera origin")
        check(rebase.capture("next",observation: footprint(second.map { $0 + shifted },[:]),limit: 12) == .added,
              "Room placement keeps the same arbitrary origin")
        guard let origin = rebase.sharedOrigin else { fatalError("Missing floor origin") }
        let sharedSecond = rebase.rooms[1].polygon.map { $0-origin }
        check(origin == shifted && zip(sharedSecond, second).allSatisfy { walkDistance($0.0,$0.1) < 0.00001 },
              "One origin rebases every room without dropping its angle or translation")
        check(rebase.capture("limit",observation: footprint(detached,[:]),limit: 2) == .roomLimit,
              "The ledger enforces the export room limit")

        let concave: [WalkPoint] = [[0,0],[4,0],[4,1],[1,1],[1,4],[0,4]]
        let probe: [WalkPoint] = [[0.5,0.5],[1.5,0.5],[1.5,1.5],[0.5,1.5]]
        check(near(walkOverlap(concave,probe),0.75), "Concave room overlap measures the intersecting polygon area")

        guard var gate = WalkDoorGate(a: WalkPoint(4,1),b: WalkPoint(4,2),room: roomA) else {
            fatalError("No crossing gate for a valid doorway")
        }
        check(!gate.update(WalkPoint(3.55,1.5),timestamp: 1), "Approaching a jamb does not split a room")
        check(!gate.update(WalkPoint(4.36,2.85),timestamp: 2), "Walking beside the opening does not split a room")
        check(!gate.update(WalkPoint(4.45,2.8),timestamp: 2.2), "The gate stays clear after passing outside the jambs")
        gate.reset()
        check(!gate.update(WalkPoint(3.55,1.5),timestamp: 3), "Walking inside the doorway arms it")
        check(!gate.update(WalkPoint(4.3,1.5),timestamp: 3.5), "One pose beyond the door is insufficient")
        check(!gate.update(WalkPoint(4.4,1.5),timestamp: 3.6), "Two poses beyond the door are insufficient")
        check(gate.update(WalkPoint(4.5,1.5),timestamp: 3.7), "A sustained crossing through the span splits the capture")

        var storeys = WalkStoreys<String>(roomLimit: 12)
        check(storeys.setFloor(-1.42), "The first floor uses the measured AR height")
        check(storeys.capture("ground entrance",observation: footprint(roomA,anchorFeatures)) == .added,
              "The ground floor records its first room")
        check(storeys.capture("ground office",observation: footprint(roomB,[:])) == .added,
              "The ground floor records a second room before going upstairs")
        check(storeys.capture("ground entrance revisited",observation: footprint(revisited,driftedFeatures)) == .revisited(0),
              "A downstairs revisit corrects the live camera transform before ascent")
        let corrected = storeys.walk.cameraTransform
        let originBeforeAscent = storeys.sharedOrigin
        check(storeys.continueUpstairs(), "The reviewed ground floor can be saved before walking upstairs")
        check(storeys.walk.cameraTransform == corrected && !storeys.walk.canUndo,
              "A new level inherits loop correction but has independent undo history")
        check(storeys.levels.count == 1 && storeys.sharedOrigin == originBeforeAscent,
              "An unfinished ascent can export the ground floor in its original frame")
        check(!storeys.setFloor(-1.42) && !storeys.setFloor(-0.2) && !storeys.setFloor(5.8),
              "The previous floor, a low landing and a rise of over seven metres are rejected")
        check(storeys.capture("stairs",observation: footprint(revisited,[:])) == .partial,
              "Room evidence cannot be saved before confirming the floor upstairs")
        check(storeys.setFloor(1.78), "The floor 3.20 metres above the ground floor can be confirmed")
        check(storeys.capture("upstairs entrance",observation: footprint(revisited,driftedFeatures)) == .added,
              "A room may overlap the outline and feature IDs of a room downstairs")
        check(zip(storeys.walk.rooms[0].polygon,first).allSatisfy { walkDistance($0.0,$0.1) < 0.02 },
              "The upstairs outline is placed with the carried camera correction")
        check(storeys.continueUpstairs(), "A second completed level permits a continuous ascent")
        var interrupted = storeys
        interrupted.endTracking()
        check(!interrupted.setFloor(4.92) && !interrupted.continueUpstairs(),
              "A lost map cannot be used to confirm another level")
        check(interrupted.levels.count == 2 && interrupted.roomCount == 3 && interrupted.sharedOrigin == originBeforeAscent,
              "An interruption during ascent preserves the confirmed levels and shared frame")
        check(storeys.setFloor(4.92), "The next rise is measured from the preceding level")
        for i in 0..<9 {
            let outline = roomA.map { $0 + WalkPoint(Double(i) * 6,0) }
            check(storeys.capture("top room \(i)",observation: footprint(outline,[:])) == .added,
                  "The top level uses the remaining room capacity")
        }
        let extra = roomA.map { $0 + WalkPoint(54,0) }
        check(storeys.capture("over limit",observation: footprint(extra,[:])) == .roomLimit && !storeys.continueUpstairs(),
              "The capture is capped at twelve rooms across all levels")
        check(storeys.levels.count == 3 && near(storeys.levels[1].height - storeys.levels[0].height,3.2) &&
              near(storeys.levels[2].height - storeys.levels[0].height,6.34) && storeys.sharedOrigin == originBeforeAscent,
              "Three recorded levels share the original origin and have cumulative elevations")

        print("PASS WalkCheck: rotated rooms, revisit with outlier, false loops, partial capture, overlap rollback, undo, uncertainty, origin, doorway, storeys")
    }

    private static func check(_ condition: @autoclosure () -> Bool, _ message: String) {
        if !condition() { fatalError(message) }
    }

    private static func near(_ a: Double,_ b: Double) -> Bool { abs(a-b) < 0.00001 }

    private static func box(width: Double,depth: Double) -> [WalkPoint] {
        [[0,0],[width,0],[width,depth],[0,depth]]
    }

    private static func landmarks(for room: [WalkPoint],startingAt start: UInt64) -> [UInt64: WalkLandmark] {
        let a = room[0], u = room[1]-a, v = room[3]-a
        let locations: [WalkPoint] = [
            [0.16,0.16],[0.36,0.10],[0.87,0.14],[0.91,0.59],
            [0.78,0.91],[0.60,0.92],[0.13,0.91],[0.18,0.55],
        ]
        return Dictionary(uniqueKeysWithValues: locations.enumerated().map { index, p in
            (start + UInt64(index),WalkLandmark(point: a+u*p.x+v*p.y,height: 1.15))
        })
    }

    private static func footprint(_ room: [WalkPoint],_ landmarks: [UInt64: WalkLandmark],sides: [Double]? = nil) -> WalkFootprint {
        WalkFootprint(outline: room,landmarks: landmarks,coverage: WalkCoverage(),wallSupport: sides ?? room.map { _ in 0.8 })
    }
}
