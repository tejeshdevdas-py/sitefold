import Foundation
import simd

/// Versioned, metric exchange format. No AR session, imagery or device metadata.
struct Scan: Encodable {
    let format = "sitefold-lidar"
    let version = 1
    let units = "m"
    var name = "Scanned room"
    var floors: [[Point]] = []
    var walls: [Wall] = []
    var openings: [Opening] = []
    var objects: [Fixture] = []

    enum Confidence: String, Encodable { case low, medium, high }
    enum OpeningType: String, Encodable { case door, window, passage }
    enum FixtureType: String, Encodable {
        case bath, bed, chair, stove, fridge, sink, sofa, wardrobe, table, tv, toilet, unknown
    }

    struct Point: Encodable {
        let x, y: Float

        // RoomPlan uses an upright Y axis. Project world X and Z down onto the plan.
        init(_ local: SIMD3<Float>, in transform: simd_float4x4) {
            let world = transform * SIMD4<Float>(local, 1)
            x = world.x
            y = world.z
        }
    }

    struct Span {
        let a, b: Point
        init(_ transform: simd_float4x4, width: Float) {
            a = Point([-width / 2, 0, 0], in: transform)
            b = Point([width / 2, 0, 0], in: transform)
        }
    }

    struct Wall: Encodable {
        let a, b: Point
        let height: Float
        let confidence: Confidence
    }

    struct Opening: Encodable {
        let a, b: Point
        let type: OpeningType
        let confidence: Confidence
    }

    struct Fixture: Encodable {
        let x, y, w, d, angle: Float
        let type: FixtureType
        let confidence: Confidence

        init(_ transform: simd_float4x4, size: SIMD3<Float>, type: FixtureType, confidence: Confidence) {
            let center = Point(.zero, in: transform)
            x = center.x
            y = center.y
            w = size.x
            d = size.z
            let axis = transform.columns.0
            angle = atan2(axis.z, axis.x) * 180 / .pi
            self.type = type
            self.confidence = confidence
        }
    }

    func json() throws -> String {
        String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
    }
}
