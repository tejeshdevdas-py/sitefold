import Foundation

struct RenovationPreview: Decodable {
    struct Point: Decodable {
        let x: Double
        let y: Double

        func distance(to other: Point) -> Double { hypot(other.x - x, other.y - y) }

        fileprivate var valid: Bool {
            (-10_000...10_000).contains(x) && (-10_000...10_000).contains(y)
        }
    }

    struct Room: Decodable {
        enum Finish: String, Decodable {
            case oak, walnut, ash, stone, slate, linen
        }

        struct Opening: Decodable {
            enum Kind: String, Decodable { case door, window, passage }

            let edge: Int
            let t: Double
            let width: Double
            let type: Kind
        }

        struct Item: Decodable {
            enum Kind: String, Decodable {
                case stairs, sofa, bed, dining, chair, table, desk, plant, tv, wardrobe
                case nightstand, counter, fridge, sink, stove, bath, toilet, shower, rug
            }

            let type: Kind
            let x: Double
            let y: Double
            let w: Double
            let d: Double
            let angle: Double
        }

        struct Wall {
            struct Cut {
                let start: Double
                let end: Double
                let bottom: Double
                let top: Double
                let kind: Opening.Kind
            }

            let start: Point
            let end: Point
            let length: Double
            let cuts: [Cut]
        }

        let name: String
        let points: [Point]
        let height: Double
        let finish: Finish?
        let openings: [Opening]
        let items: [Item]

        var bounds: (origin: Point, width: Double, depth: Double) {
            let xs = points.map(\.x)
            let ys = points.map(\.y)
            let left = xs.min() ?? 0, right = xs.max() ?? 0
            let near = ys.min() ?? 0, far = ys.max() ?? 0
            return (Point(x: (left + right) / 2, y: (near + far) / 2), right - left, far - near)
        }

        var walls: [Wall] {
            let cutsByEdge = Dictionary(grouping: openings, by: \.edge)
            return points.indices.map { index in
                let start = points[index]
                let end = points[(index + 1) % points.count]
                let length = start.distance(to: end)
                let cuts = cutsByEdge[index, default: []].sorted { $0.t < $1.t }.map { opening in
                    let middle = opening.t * length
                    return Wall.Cut(
                        start: max(0, middle - opening.width / 2),
                        end: min(length, middle + opening.width / 2),
                        bottom: opening.type == .window ? min(height, 0.84) : 0,
                        top: min(height, opening.type == .window ? 2.04 : 2.1),
                        kind: opening.type
                    )
                }
                return Wall(start: start, end: end, length: length, cuts: cuts)
            }
        }

        fileprivate var valid: Bool {
            guard name.utf8.count <= 640, (3...200).contains(points.count),
                  points.allSatisfy(\.valid), (0.1...100).contains(height),
                  openings.count <= 300, items.count <= 500 else { return false }
            let bounds = bounds
            guard bounds.width <= 100, bounds.depth <= 100, validOutline else { return false }
            guard openings.allSatisfy({ opening in
                guard points.indices.contains(opening.edge), (0...1).contains(opening.t),
                      (0.000001...150).contains(opening.width) else { return false }
                let a = points[opening.edge], b = points[(opening.edge + 1) % points.count]
                return min(opening.t, 1 - opening.t) * a.distance(to: b) >= opening.width / 2 - 0.000001
            }) else { return false }
            for wall in walls {
                var previousEnd = 0.0
                for cut in wall.cuts {
                    if cut.start < previousEnd - 0.000001 { return false }
                    previousEnd = cut.end
                }
            }
            return items.allSatisfy {
                Point(x: $0.x, y: $0.y).valid &&
                (0.01...100).contains($0.w) && (0.01...100).contains($0.d) &&
                (-10_000...10_000).contains($0.angle) &&
                hypot($0.x - bounds.origin.x, $0.y - bounds.origin.y) <= 150
            }
        }

        private var validOutline: Bool {
            let origin = points[0]
            var twiceArea = 0.0
            for i in points.indices {
                let a = points[i], b = points[(i + 1) % points.count]
                if a.distance(to: b) < 0.0999999 { return false }
                twiceArea += (a.x - origin.x) * (b.y - origin.y) - (b.x - origin.x) * (a.y - origin.y)
                let c = points[(i + 2) % points.count]
                if Self.touches(c, a, b) || Self.touches(a, b, c) { return false }
                for j in points.indices.dropFirst(i + 2) {
                    if i == 0 && j == points.count - 1 { continue }
                    let c = points[j], d = points[(j + 1) % points.count]
                    if Self.intersects(a, b, c, d) { return false }
                }
            }
            return abs(twiceArea) >= 0.08 - 0.0000001
        }

        private static func cross(_ a: Point, _ b: Point, _ c: Point) -> Double {
            (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        }

        private static func touches(_ p: Point, _ a: Point, _ b: Point) -> Bool {
            let tolerance = 0.0000001
            return abs(cross(a, b, p)) <= tolerance * a.distance(to: b) &&
                p.x >= min(a.x, b.x) - tolerance && p.x <= max(a.x, b.x) + tolerance &&
                p.y >= min(a.y, b.y) - tolerance && p.y <= max(a.y, b.y) + tolerance
        }

        private static func intersects(_ a: Point, _ b: Point, _ c: Point, _ d: Point) -> Bool {
            let oppositeSides = (cross(a, b, c) < 0) != (cross(a, b, d) < 0) &&
                (cross(c, d, a) < 0) != (cross(c, d, b) < 0)
            return oppositeSides || touches(a, c, d) || touches(b, c, d) || touches(c, a, b) || touches(d, a, b)
        }
    }

    struct Baseline: Decodable {
        let name: String
        let room: Room
    }

    enum InputError: LocalizedError {
        case invalid

        var errorDescription: String? {
            "This room could not be opened in AR. Check the room outline and its dimensions in the editor."
        }
    }

    let version: Int
    let current: Room
    let baseline: Baseline?

    static func decode(_ body: Any) throws -> Self {
        guard let json = body as? String, json.utf8.count <= 400 * 1024,
              let preview = try? JSONDecoder().decode(Self.self, from: Data(json.utf8)),
              preview.version == 1, preview.current.valid else { throw InputError.invalid }
        if let baseline = preview.baseline {
            guard baseline.name.utf8.count <= 640, baseline.room.valid,
                  baseline.room.bounds.origin.distance(to: preview.current.bounds.origin) <= 150
            else { throw InputError.invalid }
        }
        return preview
    }
}
