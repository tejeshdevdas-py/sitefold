import Foundation

typealias WalkPoint = SIMD2<Double>

struct WalkTransform: Equatable {
    var angle: Double = 0
    var offset: WalkPoint = .zero

    func direction(_ p: WalkPoint) -> WalkPoint {
        let c = cos(angle), s = sin(angle)
        return WalkPoint(c*p.x-s*p.y, s*p.x+c*p.y)
    }

    func point(_ p: WalkPoint) -> WalkPoint { direction(p) + offset }

    func followed(by next: WalkTransform) -> WalkTransform {
        WalkTransform(angle: angle + next.angle, offset: next.point(offset))
    }

    func fraction(_ weight: Double, around pivot: WalkPoint) -> WalkTransform {
        var step = WalkTransform(angle: angle * weight)
        step.offset = pivot + (point(pivot) - pivot) * weight - step.direction(pivot)
        return step
    }
}

struct WalkLandmark {
    let point: WalkPoint
    let height: Double
}

struct WalkCoverage {
    struct Tile: Hashable {
        private let x: Int
        private let y: Int
        static let size = 0.6

        init(_ p: WalkPoint) {
            x = Int(floor(p.x / Self.size))
            y = Int(floor(p.y / Self.size))
        }

        var center: WalkPoint {
            WalkPoint((Double(x) + 0.5) * Self.size, (Double(y) + 0.5) * Self.size)
        }
    }

    struct Cell {
        var samples = 0
        var support: Double = 0
        var confidence: Double { samples == 0 ? 0 : support / Double(samples) }
    }

    private(set) var cells = [Tile: Cell]()
    private var last: WalkPoint?

    mutating func record(_ point: WalkPoint, evidence: Double) {
        guard abs(point.x) < 1000, abs(point.y) < 1000, evidence.isFinite,
              last.map({ walkDistance($0, point) >= 0.18 }) ?? true else { return }
        let tile = Tile(point)
        if let cell = cells[tile], cell.samples >= 64 { return }
        guard cells.count < 1500 || cells[tile] != nil else { return }
        last = point
        cells[tile, default: Cell()].samples += 1
        cells[tile, default: Cell()].support += min(1, max(0, evidence))
    }

    func confidence(near point: WalkPoint) -> Double? {
        guard abs(point.x) < 1000, abs(point.y) < 1000 else { return nil }
        return cells[Tile(point)]?.confidence
    }
}

struct WalkFootprint {
    let outline: [WalkPoint]
    let landmarks: [UInt64: WalkLandmark]
    let coverage: WalkCoverage
    let wallSupport: [Double]

    var center: WalkPoint { outline.reduce(.zero, +) / Double(outline.count) }
    var isComplete: Bool {
        (3...24).contains(outline.count) &&
        outline.allSatisfy { abs($0.x) < 1000 && abs($0.y) < 1000 } &&
        walkArea(outline) >= 0.25 && wallSupport.count == outline.count &&
        wallSupport.allSatisfy { $0 >= 0.32 }
    }
}

enum WalkCaptureOutcome: Equatable {
    case added, revisited(Int)
    case partial, overlap, ambiguous, unsafeCorrection, roomLimit

    var accepted: Bool {
        switch self {
        case .added, .revisited: return true
        default: return false
        }
    }

    var message: String {
        switch self {
        case .added: return "Room saved. Walk through the doorway to continue."
        case .revisited(let room): return "Matched room \(room + 1). The floor alignment was updated."
        case .partial: return "Scan the remaining wall sections or mark the corners before saving this room."
        case .overlap: return "This outline overlaps a saved room. Rescan from inside the room or discard this segment."
        case .ambiguous: return "More than one revisit matches this room. Capture more distinctive surfaces."
        case .unsafeCorrection: return "The revisit would move rooms too far or make them overlap. Capture the doorway and nearby walls again."
        case .roomLimit: return "This capture already has the maximum number of rooms."
        }
    }
}

struct WalkLedger<Room> {
    struct Placement {
        let room: Room
        let observation: WalkFootprint
        var transform: WalkTransform
        var polygon: [WalkPoint] { observation.outline.map(transform.point) }
    }

    private struct Saved {
        var rooms = [Placement]()
        var transform = WalkTransform()
        var lastOutcome: WalkCaptureOutcome?
    }

    private var state: Saved
    private var history = [Saved]()

    init(cameraTransform: WalkTransform = WalkTransform()) {
        state = Saved(transform: cameraTransform)
    }

    var rooms: [Placement] { state.rooms }
    var cameraTransform: WalkTransform { state.transform }
    var sharedOrigin: WalkPoint? { state.rooms.first?.polygon.first }
    var lastOutcome: WalkCaptureOutcome? { state.lastOutcome }
    var canUndo: Bool { !history.isEmpty }

    @discardableResult
    mutating func undo() -> Bool {
        guard let prior = history.popLast() else { return false }
        state = prior
        return true
    }

    mutating func capture(_ room: Room, observation: WalkFootprint, limit: Int) -> WalkCaptureOutcome {
        guard observation.isComplete else { return .partial }
        let predicted = observation.outline.map(state.transform.point)
        let pivot = state.transform.point(observation.center)
        var matches: [(room: Int, delta: WalkTransform)] = []
        for (index, existing) in state.rooms.enumerated() {
            let polygon = existing.polygon
            let areaRatio = walkArea(predicted) / walkArea(polygon)
            guard (0.72...1.39).contains(areaRatio),
                  walkDistance(pivot, existing.transform.point(existing.observation.center)) <= 0.95,
                  let delta = revisit(observation, placed: state.transform, existing: existing, pivot: pivot) else { continue }
            let corrected = predicted.map(delta.point)
            let overlap = walkOverlap(corrected, polygon)
            guard overlap >= 0.78 * max(walkArea(corrected), walkArea(polygon)),
                  walkBoundaryAgreement(corrected, polygon) else { continue }
            matches.append((index, delta))
        }
        guard matches.count < 2 else { return .ambiguous }
        if let match = matches.first {
            var next = state
            let steps = Double(next.rooms.count - match.room)
            for i in next.rooms.indices where i > match.room {
                let fraction = Double(i - match.room) / steps
                next.rooms[i].transform = next.rooms[i].transform.followed(by: match.delta.fraction(fraction, around: pivot))
            }
            next.transform = state.transform.followed(by: match.delta)
            let candidate = predicted.map(match.delta.point)
            let others = next.rooms.enumerated().filter { $0.offset != match.room }.map { $0.element.polygon }
            guard abs(next.transform.angle) <= .pi / 15,
                  walkDistance(observation.center, next.transform.point(observation.center)) <= 0.65,
                  next.rooms.allSatisfy({ placement in
                      abs(placement.transform.angle) <= .pi / 15 &&
                      walkDistance(placement.observation.center, placement.transform.point(placement.observation.center)) <= 0.65
                  }),
                  pairwiseClear(next.rooms.map(\.polygon)),
                  others.allSatisfy({ !walkConflicts(candidate, $0) }) else { return .unsafeCorrection }
            let outcome = WalkCaptureOutcome.revisited(match.room)
            next.lastOutcome = outcome
            save(next)
            return outcome
        }
        guard state.rooms.allSatisfy({ !walkConflicts(predicted, $0.polygon) }) else { return .overlap }
        guard state.rooms.count < limit else { return .roomLimit }
        var next = state
        next.rooms.append(Placement(room: room, observation: observation, transform: next.transform))
        next.lastOutcome = .added
        save(next)
        return .added
    }

    private mutating func save(_ next: Saved) {
        history.append(state)
        if history.count > 32 { history.removeFirst() }
        state = next
    }

    private func pairwiseClear(_ polygons: [[WalkPoint]]) -> Bool {
        for i in polygons.indices {
            for j in polygons.indices.dropFirst(i + 1) where walkConflicts(polygons[i], polygons[j]) { return false }
        }
        return true
    }

    private func revisit(_ current: WalkFootprint, placed: WalkTransform, existing: Placement,
                         pivot: WalkPoint) -> WalkTransform? {
        let shared = current.landmarks.keys.filter { existing.observation.landmarks[$0] != nil }.sorted()
        let stride = max(1, Int(ceil(Double(shared.count) / 64)))
        let sampled = Swift.stride(from: 0,to: shared.count,by: stride).map { shared[$0] }
        let pairs = sampled.compactMap { id -> (WalkPoint, WalkPoint)? in
            guard let observed = current.landmarks[id],
                  let anchor = existing.observation.landmarks[id], abs(anchor.height - observed.height) <= 0.25 else { return nil }
            let a = placed.point(observed.point), b = existing.transform.point(anchor.point)
            guard walkDistance(a, b) <= 0.85, walkDistance(a, pivot) < 8 else { return nil }
            return (a, b)
        }
        guard pairs.count >= 6 else { return nil }
        var best = [(WalkPoint, WalkPoint)]()
        for i in pairs.indices {
            for j in pairs.indices.dropFirst(i + 1) {
                let a = pairs[j].0 - pairs[i].0, b = pairs[j].1 - pairs[i].1
                let length = walkDistance(a, .zero)
                guard length >= 0.65, abs(walkDistance(b, .zero) - length) < 0.12 else { continue }
                var rotation = WalkTransform(angle: atan2(walkCross(a, b), walkDot(a, b)))
                guard abs(rotation.angle) <= .pi / 22 else { continue }
                rotation.offset = pairs[i].1 - rotation.direction(pairs[i].0)
                guard walkDistance(rotation.point(pivot), pivot) <= 0.45 else { continue }
                let inliers = pairs.filter { walkDistance(rotation.point($0.0), $0.1) <= 0.11 }
                if inliers.count > best.count { best = inliers }
                if inliers.count == pairs.count { break }
            }
            if best.count == pairs.count { break }
        }
        guard best.count >= 6, best.count * 4 >= sampled.count * 3 else { return nil }
        let count = Double(best.count)
        let x = best.reduce(WalkPoint.zero) { $0 + $1.0 } / count
        let y = best.reduce(WalkPoint.zero) { $0 + $1.1 } / count
        var cross: Double = 0, dot: Double = 0
        var spread: Double = 0
        for (a, b) in best {
            cross += walkCross(a - x, b - y)
            dot += walkDot(a - x, b - y)
            spread = max(spread, walkDistance(a, x))
        }
        guard spread >= 0.6 else { return nil }
        // Reject points clustered along one line, where a wrong wall match can
        // explain observations on that line with little residual.
        guard let far = best.max(by: { walkDistance($0.0, x) < walkDistance($1.0, x) }),
              best.contains(where: { abs(walkCross(far.0 - x, $0.0 - x)) / spread >= 0.28 }) else { return nil }
        var delta = WalkTransform(angle: atan2(cross, dot))
        delta.offset = y - delta.direction(x)
        let error = best.reduce(0.0) { $0 + pow(walkDistance(delta.point($1.0), $1.1), 2) }
        guard abs(delta.angle) <= .pi / 22,
              walkDistance(delta.point(pivot), pivot) <= 0.45,
              sqrt(error / count) <= 0.08 else { return nil }
        return delta
    }
}

struct WalkStoreys<Room> {
    struct Level {
        let height: Double
        let rooms: [WalkLedger<Room>.Placement]
    }

    let roomLimit: Int
    private(set) var walk = WalkLedger<Room>()
    private(set) var completed = [Level]()
    private(set) var floorHeight: Double?
    private var trackingEnded = false

    init(roomLimit: Int) { self.roomLimit = roomLimit }

    var roomCount: Int { completed.reduce(walk.rooms.count) { $0 + $1.rooms.count } }
    var levelNumber: Int { completed.count + 1 }
    var sharedOrigin: WalkPoint? { completed.first?.rooms.first?.polygon.first ?? walk.sharedOrigin }
    var levels: [Level] {
        guard let floorHeight, !walk.rooms.isEmpty else { return completed }
        return completed + [Level(height: floorHeight,rooms: walk.rooms)]
    }
    var canContinue: Bool {
        !trackingEnded && floorHeight != nil && !walk.rooms.isEmpty && roomCount < roomLimit
    }

    func acceptsFloor(_ height: Double) -> Bool {
        guard !trackingEnded, floorHeight == nil, height.isFinite else { return false }
        guard let previous = completed.last else { return true }
        return (1.8...7).contains(height - previous.height)
    }

    mutating func setFloor(_ height: Double) -> Bool {
        guard acceptsFloor(height) else { return false }
        floorHeight = height
        return true
    }

    mutating func capture(_ room: Room, observation: WalkFootprint) -> WalkCaptureOutcome {
        guard !trackingEnded, floorHeight != nil else { return .partial }
        let remaining = roomLimit - (roomCount - walk.rooms.count)
        return walk.capture(room,observation: observation,limit: remaining)
    }

    mutating func undoRoom() -> Bool { walk.undo() }

    mutating func continueUpstairs() -> Bool {
        guard canContinue, let floorHeight else { return false }
        completed.append(Level(height: floorHeight,rooms: walk.rooms))
        walk = WalkLedger(cameraTransform: walk.cameraTransform)
        self.floorHeight = nil
        return true
    }

    mutating func endTracking() { trackingEnded = true }
}

func walkDistance(_ a: WalkPoint, _ b: WalkPoint) -> Double { hypot(a.x-b.x, a.y-b.y) }
private func walkCross(_ a: WalkPoint, _ b: WalkPoint) -> Double { a.x*b.y - a.y*b.x }
private func walkDot(_ a: WalkPoint, _ b: WalkPoint) -> Double { a.x*b.x + a.y*b.y }

func walkArea(_ polygon: [WalkPoint]) -> Double {
    abs(polygon.indices.reduce(0.0) { $0 + walkCross(polygon[$1], polygon[($1 + 1) % polygon.count]) }) * 0.5
}

func walkInside(_ p: WalkPoint, _ polygon: [WalkPoint]) -> Bool {
    var inside = false
    for i in polygon.indices {
        let a = polygon[i], b = polygon[(i + 1) % polygon.count]
        if (a.y > p.y) != (b.y > p.y), p.x < a.x + (b.x-a.x)*(p.y-a.y)/(b.y-a.y) {
            inside.toggle()
        }
    }
    return inside
}

func walkSegmentDistance(_ p: WalkPoint, _ a: WalkPoint, _ b: WalkPoint) -> Double {
    let axis = b - a
    let lengthSquared = walkDot(axis, axis)
    guard lengthSquared > 1e-10 else { return walkDistance(p, a) }
    let fraction = min(1, max(0, walkDot(p - a, axis) / lengthSquared))
    return walkDistance(p, a + fraction * axis)
}

func walkBoundaryDistance(_ p: WalkPoint, _ polygon: [WalkPoint]) -> Double {
    polygon.indices.map { walkSegmentDistance(p, polygon[$0], polygon[($0 + 1) % polygon.count]) }.min() ?? .infinity
}

private func walkBoundaryAgreement(_ a: [WalkPoint], _ b: [WalkPoint]) -> Bool {
    func agrees(_ first: [WalkPoint], _ second: [WalkPoint]) -> Bool {
        first.indices.allSatisfy { i in
            walkBoundaryDistance(first[i], second) < 0.32 &&
            walkBoundaryDistance((first[i] + first[(i + 1) % first.count]) * 0.5, second) < 0.25
        }
    }
    return agrees(a, b) && agrees(b, a)
}

private func walkConflicts(_ a: [WalkPoint], _ b: [WalkPoint]) -> Bool {
    walkOverlap(a, b) > max(0.125, min(walkArea(a), walkArea(b)) * 0.06)
}

// Polygon intersections are integrated over vertical strips. Edge crossings
// split strips wherever the ordering of their endpoints can change.
func walkOverlap(_ a: [WalkPoint], _ b: [WalkPoint]) -> Double {
    guard let leftA = a.map(\.x).min(), let rightA = a.map(\.x).max(),
          let leftB = b.map(\.x).min(), let rightB = b.map(\.x).max() else { return 0 }
    let left = max(leftA, leftB), right = min(rightA, rightB)
    guard right > left else { return 0 }
    let all = a + b
    var cuts = [left, right]
    cuts += all.map(\.x).filter { $0 > left && $0 < right }
    for i in a.indices {
        let p = a[i], r = a[(i + 1) % a.count] - p
        for j in b.indices {
            let q = b[j], s = b[(j + 1) % b.count] - q
            let d = walkCross(r, s)
            if abs(d) < 1e-10 { continue }
            let t = walkCross(q - p, s) / d, u = walkCross(q - p, r) / d
            let x = p.x + t*r.x
            if (0...1).contains(t), (0...1).contains(u), x > left, x < right { cuts.append(x) }
        }
    }
    cuts.sort()
    func ranges(_ polygon: [WalkPoint], at x: Double) -> [(Double, Double)] {
        let points = polygon.indices.compactMap { i -> Double? in
            let p = polygon[i], q = polygon[(i + 1) % polygon.count]
            guard (p.x > x) != (q.x > x) else { return nil }
            return p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x)
        }.sorted()
        return Swift.stride(from: 1, to: points.count, by: 2).map { (points[$0 - 1], points[$0]) }
    }
    var area = 0.0
    for i in cuts.indices.dropFirst() where cuts[i] - cuts[i - 1] > 1e-9 {
        let x = (cuts[i - 1] + cuts[i]) * 0.5
        let aa = ranges(a, at: x), bb = ranges(b, at: x)
        for (lowA, highA) in aa {
            for (lowB, highB) in bb {
                area += (cuts[i] - cuts[i - 1]) * max(0, min(highA, highB) - max(lowA, lowB))
            }
        }
    }
    return area
}

struct WalkDoorGate {
    let a: WalkPoint
    let b: WalkPoint
    let inward: WalkPoint
    private var approach: (point: WalkPoint, time: TimeInterval)?
    private var beyond = 0

    init?(a: WalkPoint, b: WalkPoint, room: [WalkPoint]) {
        let span = b - a
        let width = walkDistance(a, b)
        guard (0.50...2).contains(width) else { return nil }
        let midpoint = (a + b) * 0.5
        let normal = WalkPoint(-span.y, span.x) / width
        let positive = walkInside(midpoint + normal * 0.15, room)
        let negative = walkInside(midpoint - normal * 0.15, room)
        guard positive != negative else { return nil }
        self.a = a
        self.b = b
        inward = positive ? normal : -normal
    }

    mutating func update(_ point: WalkPoint, timestamp: TimeInterval) -> Bool {
        let depth = walkDot(point - a, inward)
        let distance = walkSegmentDistance(point, a, b)
        if (0.12...0.80).contains(depth), distance <= 0.85 {
            approach = (point, timestamp)
            beyond = 0
            return false
        }
        guard let approach, timestamp - approach.time <= 3,
              distance <= 1.10 else {
            reset()
            return false
        }
        guard depth < -0.25 else {
            beyond = 0
            return false
        }
        let fraction = walkDot(approach.point - a, inward) /
            walkDot(approach.point - point, inward)
        let crossing = approach.point + fraction * (point - approach.point)
        guard walkSegmentDistance(crossing, a, b) <= 0.04 else {
            reset()
            return false
        }
        beyond += 1
        return beyond >= 3
    }

    mutating func reset() {
        beyond = 0
        approach = nil
    }
}
