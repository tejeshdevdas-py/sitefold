import RoomPlan
import Foundation

extension Scan {
    init(room: CapturedRoom) throws {
        self.init()
        // The live floor is provisional. Use only the processed room's local polygon.
        guard room.floors.count <= 1 else { throw ScanIssue.multipleFloors }
        guard !room.walls.contains(where: { $0.curve != nil }) else { throw ScanIssue.curvedWall }
        for floor in room.floors where !floor.polygonCorners.isEmpty {
            floors.append(floor.polygonCorners.map { Point($0, in: floor.transform.columns) })
        }
        walls = room.walls.map { wall in
            let span = Span(wall.transform.columns, width: wall.dimensions.x)
            return Wall(a: span.a, b: span.b, height: wall.dimensions.y, confidence: wall.confidence.sitefold)
        }
        for (type, surfaces) in [(OpeningType.door, room.doors), (.window, room.windows), (.passage, room.openings)] {
            openings += surfaces.map { surface in
                let span = Span(surface.transform.columns, width: surface.dimensions.x)
                return Opening(a: span.a, b: span.b, type: type, confidence: surface.confidence.sitefold)
            }
        }
        objects = room.objects.map {
            Fixture($0.transform.columns, size: $0.dimensions, type: $0.category.sitefold, confidence: $0.confidence.sitefold)
        }
    }
}

private enum ScanIssue: LocalizedError {
    case multipleFloors, curvedWall

    var errorDescription: String? {
        switch self {
        case .multipleFloors: "Capture one room at a time. This scan has multiple floor outlines."
        case .curvedWall: "Sitefold needs straight walls. Trace this curved room manually."
        }
    }
}

private extension CapturedRoom.Confidence {
    var sitefold: Scan.Confidence {
        switch self {
        case .high: .high
        case .medium: .medium
        case .low: .low
        @unknown default: .low
        }
    }
}

private extension CapturedRoom.Object.Category {
    var sitefold: Scan.FixtureType {
        switch self {
        case .bathtub: .bath
        case .bed: .bed
        case .chair: .chair
        case .oven, .stove: .stove
        case .refrigerator: .fridge
        case .sink: .sink
        case .sofa: .sofa
        case .stairs: .stairs
        case .storage: .wardrobe
        case .table: .table
        case .television: .tv
        case .toilet: .toilet
        default: .unknown
        }
    }
}
