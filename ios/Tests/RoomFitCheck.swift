import Foundation

@main
struct RoomFitCheck {
    static func rejects(_ work: () throws -> Void) throws {
        do { try work(); preconditionFailure("An invalid measurement was accepted") }
        catch is RoomIssue {}
    }

    static func main() throws {
        let p: [FloorPoint] = [[0,0],[5,0],[5,4],[0,4]]
        let level = FloorReference(confirmed: -1.25)
        let point = FloorReference.intersection(origin: [0,1.5,2],direction: [0,-0.6,-0.8],level: 0)
        precondition(abs(point!.y) < 0.00001)
        precondition(FloorReference.intersection(origin: [0,1.5,2],direction: [0,-0.1,-0.995],level: 0) == nil)
        precondition(FloorReference.intersection(origin: [0,1.5,2],direction: [0,1,0],level: 0) == nil)
        precondition(level.accepts(-1.23,marks: [-1.25]))
        precondition(!level.accepts(-1.20,marks: [-1.25]))
        precondition(!level.accepts(-1.14,marks: []))
        var adjacent = try RoomPlanFit.marked(p,height: nil)
        try adjacent.addDoor([0.1,0],[1,0])
        try adjacent.addDoor([0,0.1],[0,1])
        precondition(adjacent.doors.count == 2)
        var evidence = RoomEvidence(path: [1,1,1.8,1.2,2,2],floor: -1.25,ceiling: 1.55)
        for i in p.indices {
            let a = p[i], b = p[(i+1)%4]
            let l = a*0.94 + b*0.06, r = a*0.06 + b*0.94
            evidence.walls += [l.x,l.y,r.x,r.y,-1.1,1.3,1]
        }
        var room = try RoomPlanFit.automatic(evidence)
        precondition(abs(room.area-20) < 0.001)
        try room.addDoor([1.2,0.01],[2.1,-0.01])
        try rejects { try room.addDoor([1.9,0.01],[2.8,-0.01]) }
        try rejects { try room.addDoor([0,2],[4,2]) }
        let live = try room.scan(photos: false)
        precondition(live.camera?.method == "motion" && live.camera?.scaled == false)
        precondition(live.openings.count == 1 && live.walls.count == 4)
        precondition(abs(live.walls[0].height - 2.8) < 0.0001)
        try rejects { _ = try room.scan(photos: true) }
        try rejects { _ = try room.scan(photos: false,reference: 4,metres: 3) }
        try rejects { _ = try room.scan(photos: false,reference: 0,metres: 17) }
        let scaled = try room.scan(photos: true,reference: 0,metres: room.lengths[0]*1.25)
        precondition(abs(scaled.walls[0].height - 3.5) < 0.0001)
        let guide = try RoomPlanFit.marked(p,height: nil)
        let unknown = try guide.scan(photos: false)
        precondition(unknown.camera?.heightMeasured == false && unknown.camera?.guided == true)
        let corrected = try guide.scan(photos: false,reference: 0,metres: 5.1,enteredHeight: 2.55)
        precondition(corrected.camera?.heightEntered == true && corrected.walls[0].height == 2.55)
        try rejects { _ = try RoomPlanFit.marked([p[1],p[0],p[2],p[3]],height: nil) }
        try rejects { _ = try RoomPlanFit.marked(p+[p[0]],height: nil) }
        evidence.walls.removeLast(7)
        try rejects { _ = try RoomPlanFit.automatic(evidence) }
        for scan in [live,scaled,unknown,corrected] { print(try scan.json()) }
    }
}
