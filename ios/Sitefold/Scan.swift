import Foundation

// Keep the projection independent of ARKit so it also runs in Linux CI.
// The tuple matches simd_float4x4.columns, with translation in column 3.
typealias ScanTransform = (SIMD4<Float>, SIMD4<Float>, SIMD4<Float>, SIMD4<Float>)

func worldPoint(_ local: SIMD3<Float>, in transform: ScanTransform) -> SIMD4<Float> {
    let xy = transform.0 * local.x + transform.1 * local.y
    return xy + transform.2 * local.z + transform.3
}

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
        init(_ local: SIMD3<Float>, in transform: ScanTransform) {
            let world = worldPoint(local, in: transform)
            x = world.x
            y = world.z
        }
    }

    struct Span {
        let a, b: Point
        init(_ transform: ScanTransform, width: Float) {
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

        init(_ transform: ScanTransform, size: SIMD3<Float>, type: FixtureType, confidence: Confidence) {
            let center = Point(.zero, in: transform)
            x = center.x
            y = center.y
            w = size.x
            d = size.z
            let axis = transform.0
            angle = atan2(axis.z, axis.x) * 180 / .pi
            self.type = type
            self.confidence = confidence
        }
    }

    func json() throws -> String {
        String(decoding: try JSONEncoder().encode(self), as: UTF8.self)
    }
}
