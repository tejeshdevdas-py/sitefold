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

    static func checkGroups() throws {
        for limit in [6, 12, 49, 100, 120] {
            for n in [6, 17, 100, 121, 400] {
                let windows = try PoseGeometry.batches(count: n, limit: limit)
                precondition(Set(windows.flatMap { $0 }) == Set(0..<n))
                precondition(windows.allSatisfy { $0.count <= limit && $0.count >= 6 })
                for (a, b) in zip(windows, windows.dropFirst()) {
                    precondition(a.upperBound - b.lowerBound >= 4)
                }
            }
        }
        let rotation = simd_float3x3(simd_quatf(angle: 1.26, axis: simd_normalize(SIMD3<Float>(2, 1, 3))))
        let translation = SIMD3<Float>(34, -9, 17)
        let truth = PoseGeometry.Similarity(scale: 2.8, rotation: rotation, shift: translation, support: 0)
        var incoming: [Int: SurveyCamera] = [:]
        var established: [Int: SurveyCamera] = [:]
        for i in 0..<12 {
            // Straight-line camera trajectories have no positional roll cue.
            let r = simd_float3x3(simd_quatf(angle: Float(i) / 10, axis: SIMD3<Float>(0, 1, 0)))
            let camera = sample(i, SIMD3<Float>(Float(i), 2, 7), r)
            incoming[i] = camera
            established[i] = truth.apply(camera)
        }
        incoming[4] = sample(4, SIMD3<Float>(100, 7, 42))
        incoming[7] = sample(7, SIMD3<Float>(7, 2, 7)) // wrong orientation
        let fit = try PoseGeometry.register(incoming, to: established)
        precondition(fit.support == 10)
        precondition(abs(fit.scale - 2.8) < 0.0001)
        precondition(simd_distance(fit.shift, translation) < 0.0001)
        let output = fit.apply(sample(13, SIMD3<Float>(2, 9.5, 1.5)))
        let expected = truth.apply(sample(13, SIMD3<Float>(2, 9.5, 1.5)))
        precondition(simd_distance(output.center, expected.center) < 0.0001)
        precondition(simd_distance(output.rotation.columns.0, expected.rotation.columns.0) < 0.0001)
        precondition(abs(output.near - 11.2) < 0.0001 && abs(output.far - 56) < 0.0001)
        do {
            _ = try PoseGeometry.register(incoming.filter { $0.key < 3 }, to: established)
            preconditionFailure("Accepted an unanchored camera group")
        } catch PoseError.disconnected {}
        let stationary = incoming.mapValues { camera in
            SurveyCamera(url: camera.url, width: 120, height: 520, fx: 450, fy: 450, cx: 60, cy: 260,
                         center: .zero, rotation: camera.rotation, near: 4, far: 20)
        }
        do {
            _ = try PoseGeometry.register(stationary, to: established)
            preconditionFailure("Accepted a zero baseline")
        } catch PoseError.disconnected {}
    }

    static func checkGrid() throws {
        let k = simd_float3x3(columns: (SIMD3<Float>(190, 0, 0), SIMD3<Float>(0, 191, 0),
                                       SIMD3<Float>(79.5, 119.5, 1)))
        let lifted = PoseGeometry.lift(k, from: SIMD2(160, 240), to: SIMD2(640, 960))
        precondition(lifted == SIMD4<Float>(760, 764, 319.5, 479.5))
        precondition(PoseGeometry.lift(k, from: SIMD2(240, 160), to: SIMD2(640, 960)) == nil)
        let angle = simd_quatf(angle: 0.88, axis: SIMD3<Float>(0, 1, 0))
        let r = PoseGeometry.cameraRotation(angle)
        let p = SIMD3<Float>(37, 15, -16)
        let ray = angle.act(SIMD3<Float>(1, 2, -8))
        precondition(simd_distance(r * ray, SIMD3<Float>(1, -2, 8)) < 0.0001)
        var points = [SIMD3<Float>]()
        for i in 0..<200 {
            let d = 8 + Float(i % 12) * 0.25
            points.append(p + angle.act(SIMD3<Float>(0.6, -0.5, -d)))
            points.append(p - ray)
            points.append(p + angle.act(SIMD3<Float>(100, 0, -4)))
        }
        let range = PoseGeometry.depthRange(points: points, center: p, rotation: r,
                                            k: lifted!, width: 640, height: 960)!
        precondition(abs(range.near - 6.4) < 0.001 && abs(range.far - 13.115) < 0.001)
        let bad = PoseGeometry.depthRange(points: [SIMD3<Float>](repeating: p - ray, count: 100),
                                          center: p, rotation: r, k: lifted!, width: 640, height: 960)
        precondition(bad == nil)
    }

    static func checkLens() throws {
        let lut = try SurveyOptics.inverse([0, 0.05, 0.10])
        for i in stride(from: 1, through: 4096, by: 13) {
            let target = Float(i) / 4096
            let source = target * lut[i]
            precondition(abs(source * (1 + source * 0.10) - target) < 0.00001)
        }
        for invalid: [Float] in [[0, 0.4, -0.5], [0, 0.3, -0.2]] {
            do {
                _ = try SurveyOptics.inverse(invalid)
                preconditionFailure("Accepted a folding radial map")
            } catch PoseError.distortion {}
        }
        var camera = sample(0, .zero)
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
        camera.opticalCenter = SIMD2<Float>(60, 260)
        camera.distortion = [0.1, 0.1]
        let image = try SurveyOptics.rectified(source, camera: camera)
        precondition(image.width == 120 && image.height == 520)
        let data = image.dataProvider!.data!
        let out = CFDataGetBytePtr(data)!
        for y in [0, 8, 255, 256, 511, 512, 519] {
            let i = y * image.bytesPerRow + 4 * 10
            let sourceY = 260 + (Float(y) - 260) / 1.1
            precondition(abs(Int(out[i]) - 29) <= 2)
            precondition(abs(Int(out[i + 1]) - Int(sourceY / 3)) <= 2)
            precondition(out[i + 3] == 255)
        }
        withExtendedLifetime(data) {}
    }

    static func main() throws {
        try checkGroups()
        try checkGrid()
        try checkLens()
        print("Passed pose windows, scale and orientation consensus, sparse visibility, calibration scaling and optical rectification.")
    }
}
