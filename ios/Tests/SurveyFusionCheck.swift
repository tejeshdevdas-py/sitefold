import Foundation
import simd

/// Analytic ray intersections, independent of the depth matcher. The three
/// pinhole cameras view a folded roof with a projecting dormer and a band of
/// unsupported pixels. Integration tests can reuse the fixture without @main.
enum SurveyFusionFixture {
    typealias Scene = (cameras: [SurveyCamera], neighbors: [[Int]], maps: [SurveyDepth])

    static func roof(url: URL) -> Scene {
        scene(url: url, width: 145, height: 113, focal: 175) { eye, ray in
            let side: Float = eye + 8 * ray.x >= 0 ? 0.5 : -0.5
            let roof = (8 + side * eye) / (1 - side * ray.x - 0.14 * ray.y)
            let z: Float = 5.5
            if abs(eye + z * ray.x) <= 0.67 && abs(z * ray.y) <= 0.35 { return z }
            if (1.15...1.6).contains(roof * ray.y) { return 0 }
            return roof
        }
    }

    static func plane(url: URL, width: Int, height: Int) -> Scene {
        scene(url: url, width: width, height: height, focal: 160) { _, _ in 8 }
    }

    private static func scene(url: URL, width: Int, height: Int, focal: Float,
                              depth: (Float, SIMD2<Float>) -> Float) -> Scene {
        var cameras = [SurveyCamera]()
        var maps = [SurveyDepth]()
        let cx = Float(width - 1) * 0.5, cy = Float(height - 1) * 0.5
        for eye: Float in [-0.4, 0, 0.4] {
            cameras.append(SurveyCamera(url: url, width: width, height: height, fx: focal, fy: focal,
                                        cx: cx, cy: cy, center: SIMD3(eye, 0, 0),
                                        rotation: matrix_identity_float3x3, near: 2, far: 20))
            var pixels = [Float]()
            pixels.reserveCapacity(width * height)
            for y in 0..<height {
                for x in 0..<width {
                    let ray = SIMD2((Float(x) - cx) / focal, (Float(y) - cy) / focal)
                    pixels.append(depth(eye, ray))
                }
            }
            let bytes = pixels.withUnsafeBytes { Data($0) }
            maps.append(SurveyDepth(width: width, height: height, bytes: bytes))
        }
        return (cameras, [[1, 2], [0, 2], [1, 0]], maps)
    }
}

#if !SURVEY_INTEGRATION
@main
struct SurveyFusionCheck {
    typealias Scene = SurveyFusionFixture.Scene
    typealias Point = SIMD3<Float>

    static func run(_ scene: Scene, preview: Bool = false, progress: ((Int) -> Void)? = nil,
                    observe: (Point, Point, Point) -> Void) throws -> Int {
        var faces = 0, last = -1
        try SurveyFusion.fuse(cameras: scene.cameras, neighbors: scene.neighbors,
                              load: { scene.maps[$0] }, emit: { patch in
            precondition(patch.camera >= last)
            last = patch.camera
            let cam = scene.cameras[patch.camera]
            precondition(patch.positions.count < 65_536 && patch.indices.count <= 196_608)
            precondition(patch.positions.count == patch.uv.count)
            precondition(patch.indices.count.isMultiple(of: 3))
            for (p, uv) in zip(patch.positions, patch.uv) {
                let v = cam.rotation * (p - cam.center)
                let x = cam.fx * v.x / v.z + cam.cx
                let y = cam.fy * v.y / v.z + cam.cy
                precondition(abs(x + 0.5 - uv.x * Float(cam.width)) < 0.001)
                precondition(abs(y + 0.5 - uv.y * Float(cam.height)) < 0.001)
            }
            for i in stride(from: 0, to: patch.indices.count, by: 3) {
                let a = patch.positions[Int(patch.indices[i])]
                let b = patch.positions[Int(patch.indices[i+1])]
                let c = patch.positions[Int(patch.indices[i+2])]
                precondition(simd_dot(simd_cross(b-a, c-a), cam.center-a) > 0)
                observe(a, b, c)
                faces += 1
            }
        }, preview: preview, progress: progress)
        return faces
    }

    static func main() async throws {
        let url = URL(fileURLWithPath: "Synthetic.jpg")
        let roof = SurveyFusionFixture.roof(url: url)
        var front = 0, back = 0, ridge = 0
        let full = try run(roof) { a, b, c in
            let low = min(a.z, b.z, c.z), high = max(a.z, b.z, c.z)
            precondition(low > 7 || high < 6, "A triangle bridged the front of the dormer.")
            precondition(min(a.y, b.y, c.y) > 1.14 || max(a.y, b.y, c.y) < 1.61,
                         "A triangle crossed the unsupported strip.")
            if high < 6 {
                front += 1
            } else {
                back += 1
                for p in [a, b, c] {
                    let z = 8 + 0.5 * abs(p.x) + 0.14 * p.y
                    precondition(abs(z - p.z) < 0.04, "Sloped surface drifted.")
                    if abs(p.x) < 0.1 { ridge += 1 }
                }
            }
        }
        precondition(front > 0 && back > 0 && ridge > 0)
        precondition(full < 145 * 113, "Insufficient planar simplification.")

        // A 0.4 m baseline is exactly eight pixels at z=8. The area visible
        // in at least two of the three views is therefore 128 x 96 pixels.
        let plane = SurveyFusionFixture.plane(url: url, width: 129, height: 97)
        var area: Double = 0
        var edges = [SIMD2<Int>: Int]()
        func key(_ p: Point) -> Int {
            let x = Int((20 * p.x).rounded()) + 64, y = Int((20 * p.y).rounded()) + 48
            return y * 256 + x
        }
        let planar = try run(plane) { a, b, c in
            area += Double(simd_length(simd_cross(b-a, c-a))) * 0.5
            for (u, v) in [(key(a),key(b)), (key(b),key(c)), (key(c),key(a))] {
                edges[SIMD2(min(u,v), max(u,v)), default: 0] += 1
            }
        }
        precondition(abs(area / (128 * 96 / 400.0) - 1) < 0.04, "Duplicated or missing overlap.")
        precondition(planar < 3_000)
        for (pair, count) in edges where count != 2 {
            let x1 = pair.x % 256, x2 = pair.y % 256
            let y1 = pair.x / 256, y2 = pair.y / 256
            let border = max(x1,x2) <= 1 || min(x1,x2) >= 127 || max(y1,y2) <= 1 || min(y1,y2) >= 95
            precondition(count == 1 && border, "Unpaired interior edge at \(pair).")
        }

        let large = SurveyFusionFixture.plane(url: url, width: 801, height: 451)
        let preview = try run(large, preview: true) { _, _, _ in }
        precondition(preview > 10_000 && preview <= 188_000)
        try sparseFacade(large)
        var missing = plane
        missing.maps[1] = SurveyDepth(width: 0, height: 0, bytes: Data())
        missing.maps[2] = missing.maps[1]
        let unconfirmed = try run(missing) { _, _, _ in }
        precondition(unconfirmed == 0)
        var corrupt = plane
        corrupt.maps[0] = SurveyDepth(width: 129, height: 97, bytes: Data())
        do {
            _ = try run(corrupt) { _, _, _ in }
            preconditionFailure("Accepted a truncated depth map.")
        } catch { }
        withUnsafeCurrentTask { $0?.cancel() }
        do {
            _ = try run(roof) { _, _, _ in }
            preconditionFailure("Ignored cancellation.")
        } catch is CancellationError { }
        print("Fused sloped roof and dormer into \(full) triangles. Planar area \(area), preview \(preview) faces.")
    }

    // Keep only three-by-three patches every seven pixels on a street-facing
    // elevation, plus a wide occluded strip. Over 80% of the samples and most
    // of the views are absent. The preview should preserve the supported wall.
    static func sparseFacade(_ original: Scene) throws {
        var scene = original
        let w = original.cameras[0].width, h = original.cameras[0].height
        for i in scene.cameras.indices {
            let shift = 8 * i
            var z = [Float](repeating: 0, count: w*h)
            for y in 0..<h where y % 7 < 3 && !(190...250).contains(y) {
                for x in 0..<w where (x + shift) % 7 < 3 { z[y*w+x] = 8 }
            }
            scene.maps[i] = SurveyDepth(width: w, height: h, bytes: z.withUnsafeBytes { Data($0) })
        }
        for _ in 0..<18 {
            scene.cameras.append(original.cameras[0])
            scene.neighbors.append([0, 1])
            scene.maps.append(SurveyDepth(width: 0, height: 0, bytes: Data()))
        }
        var visits = [Int]()
        var area: Double = 0
        let faces = try run(scene, preview: true, progress: { visits.append($0) }) { a, b, c in
            precondition(min(a.y, b.y, c.y) > 1 || max(a.y, b.y, c.y) < -1,
                         "The preview crossed an occluder.")
            area += Double(simd_length(simd_cross(b-a, c-a))) * 0.5
        }
        precondition(visits == [0, 1, 2])
        precondition(faces <= 188_000 && area > 455 && area < 870, "Sparse preview area \(area)")
        print("Sparse wall preview area \(area) of 778 supported square units, \(faces) triangles.")
        var detailedArea: Double = 0
        _ = try run(scene) { a, b, c in
            precondition(min(a.y, b.y, c.y) > 1 || max(a.y, b.y, c.y) < -1,
                         "Local interpolation crossed an occluder.")
            detailedArea += Double(simd_length(simd_cross(b-a, c-a))) * 0.5
        }
        precondition(detailedArea > 720 && detailedArea < 810, "Gaps in detailed wall \(detailedArea)")
        print("Repaired small dropouts on \(detailedArea) square units without crossing the occluder.")
    }
}
#endif
