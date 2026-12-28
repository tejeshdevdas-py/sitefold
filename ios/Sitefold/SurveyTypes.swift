import Foundation
import simd

/// Camera coordinates use right, down, forward axes. Integer pixel
/// coordinates refer to sample centres in the oriented source image.
struct SurveyCamera: Sendable {
    let url: URL
    let width, height: Int
    let fx, fy, cx, cy: Float
    let center: SIMD3<Float>
    let rotation: simd_float3x3
    let near, far: Float
    var distortion: [Float] = []
    var opticalCenter: SIMD2<Float> = .zero
}

struct SurveyLuma: Sendable {
    let width, height: Int
    let bytes: Data
}

struct SurveyDepth: Sendable {
    let width, height: Int
    let bytes: Data

    @inline(__always) func z(_ x: Int, _ y: Int) -> Float {
        guard x >= 0, x < width, y >= 0, y < height else { return 0 }
        let offset = (y * width + x) * 4
        guard offset + 4 <= bytes.count else { return 0 }
        return bytes.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset, as: Float.self) }
    }
}

/// A contiguous chunk in one source image. UVs use the glTF top-left origin.
struct SurveyPatch {
    let camera: Int
    let positions: [SIMD3<Float>]
    let uv: [SIMD2<Float>]
    let indices: [UInt32]
}
