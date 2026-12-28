import Foundation

@main
enum RenovationPreviewCheck {
    static func main() throws {
        let current: [String: Any] = [
            "name": "Garden room",
            "points": points([(102, -7), (107, -7), (107, -5), (105, -5), (105, -3), (102, -3)]),
            "height": 2.7,
            "finish": "ash",
            "openings": [
                ["edge": 0, "t": 0.8, "width": 1.2, "type": "window"],
                ["edge": 0, "t": 0.2, "width": 0.9, "type": "door"],
                ["edge": 3, "t": 0.5, "width": 1.4, "type": "passage"],
                ["edge": 5, "t": 0.0125, "width": 0.1, "type": "passage"],
            ],
            "items": [
                ["type": "sofa", "x": 103.15, "y": -6.48, "w": 2.35, "d": 0.94, "angle": 180],
            ],
        ]
        var saved = current
        saved["points"] = points([(101, -7), (107, -7), (107, -5), (105, -5), (105, -3), (101, -3)])
        saved["finish"] = "oak"
        saved["items"] = []

        let preview = try RenovationPreview.decode(payload(current, baseline: ["name": "Before", "room": saved]))
        let room = preview.current
        let origin = room.bounds.origin
        precondition(room.bounds.width == 5 && room.bounds.depth == 4 && room.height == 2.7)
        precondition(origin.x == 104.5 && origin.y == -5)
        precondition(preview.baseline?.name == "Before")
        precondition(preview.baseline?.room.points.first?.x == 101)
        precondition(preview.baseline?.room.bounds.origin.x == 104)
        precondition(room.finish == .ash && preview.baseline?.room.finish == .oak)
        precondition(room.items.first?.w == 2.35 && room.items.first?.angle == 180)

        let cuts = room.walls[0].cuts
        precondition(room.walls.count == 6 && room.walls[0].length == 5)
        precondition(cuts.map(\.kind) == [.door, .window])
        precondition(abs(cuts[0].start - 0.55) < 0.000001 && cuts[0].bottom == 0 && cuts[0].top == 2.1)
        precondition(abs(cuts[1].end - 4.6) < 0.000001 && cuts[1].bottom == 0.84 && cuts[1].top == 2.04)
        precondition(room.walls[3].cuts[0].kind == .passage && room.walls[3].cuts[0].bottom == 0)
        precondition(room.walls[5].cuts[0].start == 0)

        let noBaseline = try RenovationPreview.decode(payload(current))
        precondition(noBaseline.baseline == nil)
        let shortRoom = try RenovationPreview.decode(payload(replace(current, "height", 1.9)))
        precondition(shortRoom.current.walls[0].cuts.allSatisfy { $0.top == 1.9 })

        rejects(try payload(current, version: 2))
        rejects(["version": 1, "current": current])
        rejects(String(repeating: " ", count: 400 * 1024 + 1))
        rejects(try payload(replace(current, "height", 0)))
        rejects(try payload(replace(current, "points", points([(0, 0), (4, 3), (0, 3), (3, 0)]))))
        rejects(try payload(replace(current, "points", points([(0, 0), (101, 0), (101, 4), (0, 4)]))))
        let first = ["edge": 0, "t": 0.5, "width": 1, "type": "door"] as [String: Any]
        rejects(try payload(replace(current, "openings", [first, replace(first, "t", 0.6)])))
        rejects(try payload(replace(current, "openings", [replace(first, "edge", 6)])))
        rejects(try payload(replace(current, "openings", [replace(first, "t", 0.99)])))
        rejects(try payload(replace(current, "openings", [replace(first, "type", "arch")])))
        let item = ["type": "sofa", "x": 103, "y": -6, "w": 2.35, "d": 0.94, "angle": 0] as [String: Any]
        rejects(try payload(replace(current, "items", [replace(item, "w", -1)])))
        rejects(try payload(replace(current, "items", Array(repeating: item, count: 501))))
        rejects(try payload(current, baseline: ["name": "Before", "room": replace(saved, "height", -3)]))
        print("AR room payload, metre dimensions, wall cuts, and saved layout checks passed.")
    }

    private static func points(_ pairs: [(Double, Double)]) -> [[String: Double]] {
        pairs.map { ["x": $0.0, "y": $0.1] }
    }

    private static func replace(_ values: [String: Any], _ field: String, _ replacement: Any) -> [String: Any] {
        var changed = values
        changed[field] = replacement
        return changed
    }

    private static func payload(_ current: [String: Any], baseline: [String: Any]? = nil, version: Int = 1) throws -> String {
        var fields: [String: Any] = ["version": version, "current": current]
        if let baseline { fields["baseline"] = baseline }
        return String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
    }

    private static func rejects(_ value: Any) {
        do {
            _ = try RenovationPreview.decode(value)
            preconditionFailure("Accepted an invalid AR payload.")
        } catch RenovationPreview.InputError.invalid {
            return
        } catch {
            preconditionFailure("Unexpected AR validation error: \(error)")
        }
    }
}
