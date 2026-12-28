import Foundation
import SitefoldVision

struct RoomEvidence: Sendable {
    var walls: [Double] = []
    var samples: [Double] = []
    var path: [Double] = []
    var floor: Double = 0
    var ceiling: Double?
    var firstHeading: FloorPoint?
}

struct RoomIssue: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

typealias FloorPoint = SIMD2<Double>

func floorDistance(_ a: FloorPoint, _ b: FloorPoint) -> Double {
    hypot(a.x-b.x, a.y-b.y)
}

// Bound cumulative drift from floor confirmation as well as shifts after
// each manual observation. A slowly moving anchor can pass a per-frame gate.
struct FloorReference {
    let confirmed: Double
    func accepts(_ value: Double, marks: [Double]) -> Bool {
        abs(value-confirmed) <= 0.09 && marks.allSatisfy { abs(value-$0) <= 0.03 }
    }

    static func intersection(origin: SIMD3<Float>, direction: SIMD3<Float>, level: Double) -> FloorPoint? {
        guard direction.y < -0.18 else { return nil }
        let distance = (Float(level)-origin.y)/direction.y
        guard distance > 0, distance < 6 else { return nil }
        let p = origin + direction*distance
        guard p.x.isFinite && p.z.isFinite else { return nil }
        return FloorPoint(Double(p.x),Double(p.z))
    }
}

struct RoomPlanFit: Sendable {
    struct Side: Sendable {
        let support: Double
        let residual: Double
        let observed: Double
    }

    let corners: [FloorPoint]
    let sides: [Side]
    let height: Double?
    let guided: Bool
    var doors = [(FloorPoint, FloorPoint, Int)]()
    var viewpoint: FloorPoint?
    var heading: FloorPoint?

    var lengths: [Double] {
        corners.indices.map { floorDistance(corners[$0], corners[($0+1) % corners.count]) }
    }

    var area: Double {
        abs(corners.indices.reduce(0.0) { result, i in
            let a = corners[i], b = corners[(i+1) % corners.count]
            return result + a.x*b.y - b.x*a.y
        }) * 0.5
    }

    var residual: Double { sides.map(\.residual).max() ?? 0 }

    static func automatic(_ evidence: RoomEvidence) throws -> RoomPlanFit {
        try Task.checkCancellation()
        var values = [Double](repeating: 0, count: 24 * 5)
        guard evidence.walls.count.isMultiple(of: 7), evidence.samples.count.isMultiple(of: 3),
              evidence.path.count.isMultiple(of: 2), evidence.path.count >= 2,
              evidence.walls.count <= 7 * 512, evidence.samples.count <= 3 * 60_000,
              evidence.path.count <= 2 * 2000, evidence.floor.isFinite else {
            throw RoomIssue("The measurement set is incomplete. Start a new room.")
        }
        let count = Int(sf_room_fit(evidence.walls, Int32(evidence.walls.count / 7),
                                    evidence.samples, Int32(evidence.samples.count / 3),
                                    evidence.path, Int32(evidence.path.count / 2),
                                    evidence.floor, evidence.ceiling ?? .nan, &values, 24))
        try Task.checkCancellation()
        guard (3...24).contains(count) else {
            throw RoomIssue("The walls do not form a supported outline. Include each corner from both sides or use guided corners.")
        }
        var vertices = [FloorPoint](), edges = [Side]()
        for i in 0..<count {
            let k = 5 * i
            vertices.append(FloorPoint(values[k], values[k+1]))
            let edge = Side(support: values[k+2], residual: values[k+3], observed: values[k+4])
            guard (0...1).contains(edge.support), (0...0.2).contains(edge.residual),
                  edge.observed > 0, edge.observed.isFinite else {
                throw RoomIssue("Wall measurements disagree. Move closer and repeat the scan.")
            }
            edges.append(edge)
        }
        let height = evidence.ceiling.map { $0 - evidence.floor }
        var result = RoomPlanFit(corners: vertices, sides: edges, height: height, guided: false)
        result.viewpoint = FloorPoint(evidence.path[0], evidence.path[1])
        result.heading = evidence.firstHeading
        try result.validate()
        return result
    }

    static func marked(_ corners: [FloorPoint], height: Double?) throws -> RoomPlanFit {
        let result = RoomPlanFit(corners: corners, sides: [], height: height, guided: true)
        try result.validate()
        return result
    }

    private func validate() throws {
        let n = corners.count
        guard (3...24).contains(n), corners.allSatisfy({ abs($0.x) < 1000 && abs($0.y) < 1000 }),
              area >= 0.25, lengths.allSatisfy({ (0.12...100).contains($0) }) else {
            throw RoomIssue("Mark 3–24 distinct corners in order. Leave out the repeated starting point.")
        }
        func turn(_ a: FloorPoint, _ b: FloorPoint, _ c: FloorPoint) -> Double {
            (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x)
        }
        for i in corners.indices {
            let a = corners[i], b = corners[(i+1)%n]
            let c = corners[(i+2)%n]
            if abs(turn(a,b,c)) < 0.001 * floorDistance(a,b) * floorDistance(b,c) {
                throw RoomIssue("Remove the extra mark along a straight wall.")
            }
            for j in corners.indices.dropFirst(i+2) where !(i == 0 && j == n-1) {
                let p = corners[j], q = corners[(j+1)%n]
                if max(a.x,b.x) < min(p.x,q.x) || max(p.x,q.x) < min(a.x,b.x) ||
                   max(a.y,b.y) < min(p.y,q.y) || max(p.y,q.y) < min(a.y,b.y) { continue }
                if turn(a,b,p) * turn(a,b,q) <= 0 && turn(p,q,a) * turn(p,q,b) <= 0 {
                    throw RoomIssue("Wall lines cross. Check the order of the corners.")
                }
            }
        }
    }

    // Only keep jambs on the same wall. A failed projection is surfaced to
    // the user instead of silently shifting a doorway around a corner.
    mutating func addDoor(_ a: FloorPoint, _ b: FloorPoint) throws {
        var best: (FloorPoint, FloorPoint, Double, Int)?
        for i in corners.indices {
            let p = corners[i], q = corners[(i+1) % corners.count]
            let v = q-p, length = floorDistance(p,q)
            let axis = v / length
            func along(_ x: FloorPoint) -> Double {
                (x.x-p.x)*axis.x + (x.y-p.y)*axis.y
            }
            let start = min(along(a),along(b)), end = max(along(a),along(b))
            guard start >= -0.035, end <= length + 0.035, (0.35...4).contains(end-start) else { continue }
            let d = max(floorDistance(a,p+axis*along(a)),floorDistance(b,p+axis*along(b)))
            if d <= 0.15 && d < (best?.2 ?? .infinity) {
                best = (p+axis*max(0,start),p+axis*min(length,end),d,i)
            }
        }
        guard let (l,r,_,wall) = best else {
            throw RoomIssue("A door does not line up with a measured wall. Undo its marks and try again.")
        }
        let midpoint = (l+r)*0.5
        for (u,v,i) in doors where i == wall && floorDistance(midpoint,(u+v)*0.5) < (floorDistance(l,r)+floorDistance(u,v))*0.5 {
            throw RoomIssue("Door measurements overlap. Remove the repeated marks.")
        }
        doors.append((l,r,wall))
    }

    func factor(reference: Int?, metres: Double?, photos: Bool) throws -> Double {
        guard let i = reference else {
            guard !photos, metres == nil else { throw RoomIssue("Choose one wall and enter its measured length to set the scale.") }
            return 1
        }
        guard corners.indices.contains(i), let metres, (0.12...100).contains(metres) else {
            throw RoomIssue("Enter a measured length in metres.")
        }
        let multiplier = metres / lengths[i]
        let range = photos ? 0.35...3.0 : 0.8...1.2
        guard range.contains(multiplier), lengths.allSatisfy({ (0.12...100).contains($0*multiplier) }) else {
            throw RoomIssue("That value disagrees with the scan. Verify the wall and units or rescan.")
        }
        return multiplier
    }

    func scan(photos: Bool, reference: Int? = nil, metres: Double? = nil,
              enteredHeight: Double? = nil, sharedOrigin: FloorPoint? = nil) throws -> Scan {
        let scale = try factor(reference: reference, metres: metres, photos: photos)
        let measured = height.map { $0 * scale }.flatMap { (1.2...30).contains($0) ? $0 : nil }
        let h = enteredHeight ?? measured ?? 2.7
        guard (1.2...30).contains(h) else { throw RoomIssue("Check the ceiling height in metres.") }
        let origin = sharedOrigin ?? corners[0]
        func point(_ p: FloorPoint) -> Scan.Point {
            let local = (p - origin) * scale
            return Scan.Point(x: Float(local.x), y: Float(local.y))
        }
        var result = Scan()
        result.name = "Camera room"
        result.floors = [corners.map(point)]
        let lengths = self.lengths
        for i in corners.indices {
            var confidence = Scan.Confidence.medium
            if !guided {
                let side = sides[i]
                if side.support < 0.55 || side.observed < 0.45 * lengths[i] || side.residual * scale > 0.035 {
                    confidence = .low
                }
            }
            result.walls.append(Scan.Wall(a: point(corners[i]), b: point(corners[(i+1) % corners.count]),
                                          height: Float(h), confidence: confidence))
        }
        result.openings = doors.map { Scan.Opening(a: point($0.0), b: point($0.1), type: .door, confidence: .medium) }
        result.camera = Scan.CameraDetails(method: photos ? "photos" : "motion",
            heightMeasured: measured != nil || enteredHeight != nil, heightEntered: enteredHeight != nil,
            scaled: reference != nil, referenceWall: reference, referenceLength: metres,
            residual: residual * scale, guided: guided)
        return result
    }
}
