import Foundation
import CoreGraphics
import simd

@main
struct SurveyPosesCheck {
    static func sample(_ id: Int, _ center: SIMD3<Float>, _ rotation: simd_float3x3 = matrix_identity_float3x3)
        -> SurveyCamera {
        SurveyCamera(url: URL(fileURLWithPath: "/sample-\(id).jpg"), width: 120, height: 520,
                     fx: 450, fy: 450, cx: 60, cy: 260, center: center,
                     rotation: rotation, near: 4, far: 20)
    }

    static func checkLens() throws {
        let focal = SurveyPoses.focal(width: 1440, height: 960, equivalent: 24)
        precondition(abs(focal - 960) < 0.001)
        precondition(SurveyPoses.focal(width: 1440, height: 960, equivalent: 0) == 0)
        var camera = sample(0, .zero)
        precondition(SurveyPoses.sameView(camera, sample(1, SIMD3(0.001, 0, 0))))
        precondition(!SurveyPoses.sameView(camera, sample(2, SIMD3(0.3, 0, 0))))
        let format = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        let ctx = CGContext(data: nil, width: 120, height: 520, bitsPerComponent: 8,
                            bytesPerRow: 480, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: format)!
        let pixels = ctx.data!.bindMemory(to: UInt8.self, capacity: 480 * 520)
        for y in 0..<520 {
            for x in 0..<120 {
                let i = y * 480 + 4 * x
                pixels[i] = UInt8(2 * x)
                pixels[i + 1] = UInt8(y / 3)
                pixels[i + 2] = 0
                pixels[i + 3] = 255
            }
        }
        let source = ctx.makeImage()!
        let identity = try SurveyOptics.rectified(source, camera: camera)
        precondition(identity === source)
        camera.radial = -0.15
        let image = try SurveyOptics.rectified(source, camera: camera)
        precondition(image.width == 120 && image.height == 520)
        let data = image.dataProvider!.data!
        let out = CFDataGetBytePtr(data)!
        for y in [0, 8, 255, 256, 511, 512, 519] {
            let i = y * image.bytesPerRow + 4 * 10
            let dy = Float(y) - 260
            let factor = 1 - Float(0.15) * (dy*dy + 2500) / 202500
            let sourceY = 260 + dy * factor
            precondition(abs(Int(out[i]) - Int(2 * (60 - 50 * factor))) <= 2)
            precondition(abs(Int(out[i + 1]) - Int(sourceY / 3)) <= 2)
            precondition(out[i + 3] == 255)
        }
        withExtendedLifetime(data) {}
    }

    static func main() async throws {
        do {
            _ = try await SurveyPoses().solve(images: []) { _ in }
            preconditionFailure("Accepted an empty capture")
        } catch PoseError.insufficient {}
        try checkLens()
        print("Passed focal prior, invalid capture and calibrated radial rectification.")
    }
}
