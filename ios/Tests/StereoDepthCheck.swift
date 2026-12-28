import Foundation
import Metal
import simd

/// Rasterize the same pitched surface and nearer dormer analytically for
/// four *different* camera poses. The estimator never sees the scene planes.
@main
struct StereoDepthCheck {
    static let width = 641, height = 161   // odd extents crossing a GPU tile edge
    static let lens: Float = 412
    static let zero = SIMD3<Float>.zero

    static func camera(_ center: SIMD3<Float>, focal: Float = lens) -> SurveyCamera {
        let yaw = simd_quatf(angle: center.x / 8.2, axis: SIMD3<Float>(0, 1, 0))
        let tilt = simd_quatf(angle: -center.y / 8.2, axis: SIMD3<Float>(1, 0, 0))
        return SurveyCamera(url: URL(fileURLWithPath: "/synthetic"), width: width, height: height,
                            fx: focal, fy: focal, cx: Float(width / 2), cy: Float(height / 2),
                            center: center, rotation: simd_float3x3(tilt * yaw), near: 4, far: 13)
    }

    /// A roof plane z = 8.2 + 0.1x - 0.45y and an occluding pentagonal front.
    static func hit(_ origin: SIMD3<Float>, _ ray: SIMD3<Float>) -> SIMD3<Float> {
        let inset = origin + ray * ((5.35 - origin.z) / ray.z)
        if abs(inset.x) < 0.56 && inset.y < 0.62 && inset.y > -0.72 + abs(inset.x) * 0.68 {
            return inset
        }
        let normal = SIMD3<Float>(-0.1, 0.45, 1)
        return origin + ray * ((8.2 - simd_dot(normal, origin)) / simd_dot(normal, ray))
    }

    static func texture(_ p: SIMD3<Float>) -> Float {
        let u = lens * p.x / p.z, v = lens * p.y / p.z
        let a = sin(0.31 * u - 0.42 * v) + cos(0.53 * u + 0.32 * v)
        let b = cos(0.76 * u - 0.25 * v) + sin(0.49 * u + 1.01 * v)
        let c = sin(1.11 * u - 0.74 * v) + cos(0.23 * u + 1.21 * v)
        return 121 + (a * 24 + b * 18 + c * 14)
    }

    static func render(_ c: SurveyCamera, gain: Float = 1) -> SurveyLuma {
        var pixels = [UInt8]()
        pixels.reserveCapacity(width * height)
        for y in 0..<height {
            for x in 0..<width {
                let ray = SIMD3<Float>((Float(x) - c.cx) / c.fx, (Float(y) - c.cy) / c.fy, 1)
                let point = hit(c.center, c.rotation.transpose * ray)
                pixels.append(UInt8(clamping: Int((gain * texture(point)).rounded())))
            }
        }
        return SurveyLuma(width: width, height: height, bytes: Data(pixels))
    }

    static func check(_ depths: [Float], name: String) {
        precondition(depths.count == width * height)
        precondition(depths.allSatisfy { $0 == 0 || (4...13).contains($0) })
        var total = [0, 0, 0]
        var errors = [[Float](), [Float](), [Float]()]
        for y in 15..<(height - 15) {
            for x in 40..<(width - 40) {
                let u = Float(x - width / 2) / lens, v = Float(y - height / 2) / lens
                let z = hit(zero, SIMD3(u, v, 1)).z
                let region: Int
                if x >= 506 && x < 518 {
                    region = 2
                } else if z < 6 && abs(u) < 0.08 && v > -0.056 && v < 0.095 {
                    region = 1
                } else if abs(u) > 0.22 {
                    region = 0
                } else {
                    continue    // exclude physically occluded slivers from the error metric
                }
                total[region] += 1
                let depth = depths[y * width + x]
                if depth > 0 { errors[region].append(abs(depth - z) / z) }
            }
        }
        for (i, label) in ["pitched roof", "dormer", "tile seam"].enumerated() {
            let sorted = errors[i].sorted()
            let ratio = Float(sorted.count) / Float(total[i])
            precondition(ratio > 0.45, "\(name) \(label) coverage \(ratio)")
            let median = sorted[sorted.count / 2]
            let p80 = sorted[sorted.count * 4 / 5]
            print("\(name) \(label) coverage \(ratio), median relative Z error \(median), p80 \(p80)")
            precondition(median < 0.018 && p80 < 0.045, "Poor \(name) depth on \(label)")
        }
    }

    // A native 48 MP frame and two shifted peers. Depth steps fall on
    // 512-pixel tile boundaries. Detail at different scales lets the solver
    // independently choose depth at both the coarse and fine pyramid levels.
    static func fullFrame(_ gpu: StereoDepth) throws {
        let w = 8064, h = 6048
        func photo(_ shift: Int) -> (SurveyCamera, SurveyLuma) {
            let camera = SurveyCamera(url: URL(fileURLWithPath: "/large"), width: w, height: h,
                                      fx: 5400, fy: 5400, cx: 4032, cy: 3024,
                                      center: SIMD3(Float(shift) * 0.4, 0, 0),
                                      rotation: matrix_identity_float3x3, near: 6, far: 16)
            var pixels = Data(count: w*h)
            pixels.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
                for y in 0..<h {
                    for x in 0..<w {
                        let front = (3072..<5120).contains(x + shift*270) && (2048..<4096).contains(y)
                        let u = x + shift * (front ? 270 : 180) + 300
                        let v = front ? y + 7000 : y
                        func grain(_ k: Int) -> Int {
                            let a = UInt32((u >> k) + (v >> k) * 9109) &* 0x9e3779b9
                            return Int(((a ^ (a >> 16)) &* 0x85ebca6b) >> 26)
                        }
                        bytes[y*w+x] = UInt8(grain(0) + grain(1) + grain(3) + grain(5))
                    }
                }
            }
            return (camera, SurveyLuma(width: w, height: h, bytes: pixels))
        }
        let (reference, pixels) = photo(0)
        let depths = try gpu.estimate(reference: reference, image: pixels, neighbors: [photo(1), photo(-1)])
        precondition(depths.count == w*h)
        var correct = [0, 0], total = [0, 0]
        for y in stride(from: 100, to: h-100, by: 13) {
            for x in stride(from: 360, to: w-360, by: 13) {
                let front = (3072..<5120).contains(x) && (2048..<4096).contains(y)
                let index = front ? 1 : 0
                total[index] += 1
                if abs(depths[y*w+x] - (front ? 8 : 12)) < 0.08 { correct[index] += 1 }
            }
        }
        print("Metal 8064 × 6048 depth samples within 8 cm: \(correct) of \(total)")
        for i in 0...1 { precondition(correct[i] * 2 > total[i]) }
    }

    static func main() throws {
        if CommandLine.arguments.contains("--metal-source") {
            print(StereoDepth.metalSource)
            return
        }
        let c = camera(zero)
        let reference = render(c)
        let cameras = [
            camera(SIMD3(1.06, 0.06, 0.09)),
            camera(SIMD3(-0.88, 0, -0.13), focal: 398),
            camera(SIMD3(0, 0.8, 0.04), focal: 420)
        ]
        let neighbors = cameras.enumerated().map { index, camera in
            (camera, render(camera, gain: 0.86 + Float(index) * 0.12))
        }
        let cpu = try StereoDepth(forceCPU: true)
        let depths = try cpu.estimate(reference: c, image: reference, neighbors: neighbors)
        check(depths, name: "CPU")
        let plain = SurveyLuma(width: width, height: height, bytes: Data(repeating: 128, count: width * height))
        let rejected = try cpu.estimate(reference: c, image: plain, neighbors: neighbors)
        precondition(rejected.allSatisfy { $0 == 0 }, "A featureless sky produced stereo matches")
        do {
            _ = try cpu.estimate(reference: c, image: reference, neighbors: [(c, reference), (c, reference)])
            preconditionFailure("Accepted a zero baseline")
        } catch { }
        if MTLCreateSystemDefaultDevice() != nil {
            let gpu = try StereoDepth()
            check(try gpu.estimate(reference: c, image: reference, neighbors: neighbors), name: "Metal")
            try fullFrame(gpu)
        } else {
            print("No Metal device. Measured the scalar reference only.")
        }
    }
}
