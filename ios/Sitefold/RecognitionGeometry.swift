import Foundation

typealias RecognitionPoint = SIMD3<Double>

private func dot(_ a: RecognitionPoint, _ b: RecognitionPoint) -> Double {
    a.x*b.x + a.y*b.y + a.z*b.z
}

private func cross(_ a: RecognitionPoint, _ b: RecognitionPoint) -> RecognitionPoint {
    RecognitionPoint(a.y*b.z-a.z*b.y, a.z*b.x-a.x*b.z, a.x*b.y-a.y*b.x)
}

private func length(_ p: RecognitionPoint) -> Double { sqrt(dot(p, p)) }

private func median(_ values: [Double]) -> Double {
    let values = values.sorted()
    return (values[(values.count-1)/2] + values[values.count/2])*0.5
}

struct RecognitionRay: Sendable {
    let origin: RecognitionPoint
    let direction: RecognitionPoint
    let angularTolerance: Double
}

struct RoomRecognition: Sendable {
    struct Marker: Sendable {
        static let payload = "SITEFOLD-SCALE-150MM-V1"
        static let metres = 0.15
        let factor: Double
        let views: Int
    }

    enum Kind: String, Sendable {
        case door, window, chair, sofa, table, bed, wardrobe
    }

    struct Surface: Sendable {
        let point: RecognitionPoint
        let view: Int
    }

    struct Opening: Sendable {
        let wall: Int
        let left, right, bottom, top: Double
        let view: Int
        let category: Kind?
    }

    struct Footprint: Sendable {
        let center, axis: SIMD2<Double>
        let width, depth, minHeight, maxHeight: Double
    }

    struct FurnitureVote: Sendable {
        let kind: Kind
        let view: Int
    }

    enum Placement: Sendable {
        case opening(wall: Int, left: Double, right: Double)
        case furniture(Footprint)
    }

    struct Suggestion: Sendable {
        let kind: Kind
        let placement: Placement
        let views: Int
    }

    var marker: Marker?
    var suggestions = [Suggestion]()
    var isMovie = false

    // Intersect full corner rays across independently translated cameras.
    // A flat or ambiguously triangulated target cannot set the room scale.
    static func calibrate(_ observations: [[RecognitionRay]]) -> Marker? {
        guard observations.count >= 3, observations.allSatisfy({ $0.count == 4 }) else { return nil }
        func triangulate(_ rays: [RecognitionRay]) -> RecognitionPoint? {
            let x = RecognitionPoint(1, 0, 0), y = RecognitionPoint(0, 1, 0), z = RecognitionPoint(0, 0, 1)
            var a = RecognitionPoint.zero, b = a, c = a, v = a
            var independent = false
            for (i, ray) in rays.enumerated() {
                let d = ray.direction
                guard abs(length(d)-1) < 0.001, (0...0.008).contains(ray.angularTolerance) else { return nil }
                a += x - d*d.x
                b += y - d*d.y
                c += z - d*d.z
                v += ray.origin - d*dot(d, ray.origin)
                for other in rays.prefix(i) {
                    if dot(d, other.direction) < 0.995 && length(ray.origin-other.origin) > 0.12 {
                        independent = true
                    }
                }
            }
            let det = dot(a, cross(b, c))
            guard independent, det > 0.00001 else { return nil }
            let p = RecognitionPoint(dot(v, cross(b, c)), dot(a, cross(v, c)), dot(a, cross(b, v))) / det
            for ray in rays {
                let delta = p - ray.origin
                guard dot(delta, ray.direction) > 0.1,
                      length(cross(delta, ray.direction)) / length(delta) <= ray.angularTolerance else { return nil }
            }
            return p
        }

        var points = [RecognitionPoint]()
        for i in 0..<4 {
            guard let p = triangulate(observations.map { $0[i] }) else { return nil }
            points.append(p)
        }
        let edges = points.indices.map { points[($0+1)%4] - points[$0] }
        let sides = edges.map(length)
        let side = median(sides)
        guard side > 0,
              sides.allSatisfy({ abs($0/side-1) <= 0.07 }),
              edges.indices.allSatisfy({ abs(dot(edges[$0], edges[($0+1)%4]) / (sides[$0]*sides[($0+1)%4])) <= 0.12 }),
              abs(length(points[0]-points[2]) / (side*sqrt(2)) - 1) <= 0.08,
              abs(length(points[1]-points[3]) / (side*sqrt(2)) - 1) <= 0.08 else { return nil }
        let scale = Marker.metres / side
        return (0.35...3.0).contains(scale) ? Marker(factor: scale, views: observations.count) : nil
    }

    static func observedFromDifferentPlaces(_ views: Set<Int>, cameras: [RecognitionPoint],
                                            around point: RecognitionPoint) -> Bool {
        guard views.count >= 3, views.allSatisfy(cameras.indices.contains) else { return false }
        let positions = views.sorted().map { cameras[$0] }
        for (i, a) in positions.enumerated() {
            for b in positions.prefix(i) where length(a-b) >= 0.20 {
                let u = a-point, v = b-point
                if dot(u, v) < 0.996 * length(u) * length(v) { return true }
            }
        }
        return false
    }

    static func openings(_ observations: [Opening], walls: [SIMD2<Double>], points: [Surface],
                         cameras: [RecognitionPoint]) -> [Suggestion] {
        guard walls.count >= 3 else { return [] }
        let candidates = observations.filter {
            walls.indices.contains($0.wall) && cameras.indices.contains($0.view) &&
            (0.28...4.5).contains($0.right-$0.left) && (0.38...4.5).contains($0.top-$0.bottom) &&
            (-0.22...2.6).contains($0.bottom) && $0.left > 0.06
        }
        var results = [Suggestion]()
        for seed in candidates {
            if results.count >= 10 { break }
            let width = seed.right - seed.left
            let limits = max(0.09, 0.13*width)
            let group = Dictionary(grouping: candidates.filter {
                $0.wall == seed.wall && abs($0.left-seed.left) < limits && abs($0.right-seed.right) < limits &&
                abs($0.bottom-seed.bottom) < 0.15 && abs($0.top-seed.top) < 0.15
            }, by: \.view).values.compactMap { $0.first }
            let views = Set(group.map(\.view))
            guard views.count >= 3 else { continue }
            let l = median(group.map(\.left)), r = median(group.map(\.right))
            let bottom = median(group.map(\.bottom)), top = median(group.map(\.top))
            let a = walls[seed.wall], b = walls[(seed.wall+1)%walls.count]
            let span = hypot(b.x-a.x, b.y-a.y)
            guard r < span-0.06, r-l >= 0.44 else { continue }
            let axis = (b-a)/span, center = a + axis*((l+r)/2)
            guard observedFromDifferentPlaces(views, cameras: cameras, around: RecognitionPoint(center.x, (bottom+top)/2, center.y))
            else { continue }
            let kind: Kind
            if abs(bottom) < 0.18 && top-bottom >= 1.15 {
                kind = .door
            } else if bottom > 0.35 && top-bottom >= 0.38 {
                kind = .window
            } else { continue }
            let overlaps = results.contains {
                guard case let .opening(wall, start, end) = $0.placement else { return false }
                return wall == seed.wall && max(l, start) < min(r, end)
            }
            guard !overlaps else { continue }

            var left = Set<Int>(), right = Set<Int>(), recess = Set<Int>()
            let reference = cameras[seed.view]
            let interior = (reference.x-a.x)*(-axis.y) + (reference.z-a.y)*axis.x
            let sign = interior >= 0 ? 1.0 : -1.0
            for sample in points {
                let p = sample.point
                guard p.y >= max(0.12, bottom+0.12), p.y <= top-0.10 else { continue }
                let x = p.x-a.x, z = p.z-a.y
                let along = x*axis.x + z*axis.y
                let distance = sign * (-x*axis.y + z*axis.x)
                if abs(distance) < 0.08 {
                    if along >= l-0.35 && along <= l-0.03 { left.insert(sample.view) }
                    if along >= r+0.03 && along <= r+0.35 { right.insert(sample.view) }
                } else if distance < -0.15 && along > l+0.1 && along < r-0.1 {
                    recess.insert(sample.view)
                }
            }
            let labeled = group.filter { $0.category == kind }.count
            guard left.count >= 2, right.count >= 2, recess.count >= 3 || labeled >= 2 else { continue }
            results.append(Suggestion(kind: kind, placement: .opening(wall: seed.wall, left: l, right: r),
                                      views: views.count))
        }
        return results
    }

    static func footprints(_ points: [Surface], walls: [SIMD2<Double>], ceiling: Double?) throws -> [Footprint] {
        guard walls.count >= 3 else { return [] }
        let edges = walls.indices.map { walls[($0+1)%walls.count] - walls[$0] }
        guard let edge = edges.max(by: { $0.x*$0.x+$0.y*$0.y < $1.x*$1.x+$1.y*$1.y }),
              hypot(edge.x, edge.y) > 0 else { return [] }
        let right = edge/hypot(edge.x, edge.y), back = SIMD2(-right.y, right.x)
        let highest = min(2.6, (ceiling ?? 3)-0.25)
        let pitch = 0.12
        func interior(_ p: SIMD2<Double>) -> Bool {
            var inside = false
            for i in walls.indices {
                let a = walls[i], e = edges[i]
                if (a.y > p.y) != (a.y+e.y > p.y) && p.x < a.x+e.x*(p.y-a.y)/e.y { inside.toggle() }
            }
            return inside
        }
        var cells = [SIMD2<Int>: [Surface]]()
        for sample in points {
            let p = sample.point
            guard p.y >= 0.12, p.y <= highest, abs(p.x) < 60, abs(p.z) < 60 else { continue }
            guard interior(SIMD2(p.x,p.z)) else { continue }
            var nearWall = false
            for i in walls.indices {
                let a = walls[i], e = edges[i]
                let dx = p.x-a.x, dz = p.z-a.y
                let t = min(1.0, max(0.0, (dx*e.x+dz*e.y)/(e.x*e.x+e.y*e.y)))
                if hypot(dx-e.x*t, dz-e.y*t) < 0.16 {
                    nearWall = true
                    break
                }
            }
            guard !nearWall else { continue }
            let x = p.x*right.x+p.z*right.y, z = p.x*back.x+p.z*back.y
            let cell = SIMD2(Int(floor(x/pitch + 1e-9)), Int(floor(z/pitch + 1e-9)))
            cells[cell, default: []].append(sample)
        }
        var remaining = Set(cells.keys)
        var found = [(Footprint, Int)]()
        let neighbors = [SIMD2<Int>(1,0), SIMD2(-1,0), SIMD2(0,1), SIMD2(0,-1)]
        let roomArea = abs(walls.indices.reduce(0.0) { partial, i in
            let a = walls[i], b = walls[(i+1)%walls.count]
            return partial + a.x*b.y - b.x*a.y
        })/2
        for cell in cells.keys.sorted(by: { ($0.x, $0.y) < ($1.x, $1.y) }) {
            try Task.checkCancellation()
            guard remaining.remove(cell) != nil else { continue }
            var component = [cell], i = 0
            while i < component.count {
                for shift in neighbors {
                    let near = component[i] &+ shift
                    if remaining.remove(near) != nil { component.append(near) }
                }
                i += 1
            }
            guard component.count >= 7 else { continue }
            let samples = component.flatMap { cells[$0] ?? [] }
            guard samples.count >= 24, Set(samples.map(\.view)).count >= 3 else { continue }
            let localX = samples.map { $0.point.x*right.x+$0.point.z*right.y }.sorted()
            let localZ = samples.map { $0.point.x*back.x+$0.point.z*back.y }.sorted()
            let localY = samples.map(\.point.y).sorted()
            let lo = samples.count/30, hi = samples.count-1-lo
            let w = localX[hi]-localX[lo], d = localZ[hi]-localZ[lo]
            let h = localY[hi], low = localY[lo]
            guard (0.28...4.0).contains(w), (0.28...4.0).contains(d),
                  h >= 0.32, low < 0.35, h-low >= 0.20,
                  w*d < 0.32*roomArea, Double(component.count)*pitch*pitch >= 0.22*w*d else { continue }
            let center = right*((localX[lo]+localX[hi])*0.5) + back*((localZ[lo]+localZ[hi])*0.5)
            let a = right*w/2, b = back*d/2
            guard [center-a-b,center-a+b,center+a-b,center+a+b].allSatisfy(interior) else { continue }
            let intersectsWall = walls.indices.contains { i in
                let start = walls[i]-center, edge = edges[i]
                let x = start.x*right.x+start.y*right.y, z = start.x*back.x+start.y*back.y
                let dx = edge.x*right.x+edge.y*right.y, dz = edge.x*back.x+edge.y*back.y
                var startT = 0.0, endT = 1.0
                for (p, step, half) in [(x,dx,w/2),(z,dz,d/2)] {
                    if abs(step) < 0.00001 {
                        if abs(p) >= half { return false }
                        continue
                    }
                    let a = (-half-p)/step, b = (half-p)/step
                    startT = max(startT,min(a,b))
                    endT = min(endT,max(a,b))
                }
                return startT < endT
            }
            guard !intersectsWall else { continue }
            found.append((Footprint(center: center, axis: right, width: w, depth: d,
                                    minHeight: low, maxHeight: h), component.count))
        }
        return found.sorted { $0.1 > $1.1 }.prefix(10).map(\.0)
    }

    static func furniture(_ footprint: Footprint, votes: [FurnitureVote],
                          cameras: [RecognitionPoint]) -> Suggestion? {
        let valid = votes.filter { [.chair, .sofa, .table, .bed, .wardrobe].contains($0.kind) }
        let center = RecognitionPoint(footprint.center.x, footprint.maxHeight*0.5, footprint.center.y)
        let groups = Dictionary(grouping: valid, by: \.kind)
        let ranked = groups.map { (kind: $0.key, views: Set($0.value.map(\.view))) }
            .sorted { $0.views.count > $1.views.count }
        guard let top = ranked.first,
              top.views.count > (ranked.dropFirst().first?.views.count ?? 0),
              observedFromDifferentPlaces(top.views, cameras: cameras, around: center) else { return nil }
        return Suggestion(kind: top.kind, placement: .furniture(footprint), views: top.views.count)
    }
}
