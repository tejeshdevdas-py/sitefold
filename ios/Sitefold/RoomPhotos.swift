import CoreGraphics
import Foundation
import ImageIO
import simd

/// Unposed, upright views from a single room. The reconstruction has no
/// physical scale until a verified marker or wall reference calibrates it.
actor RoomPhotos {
    typealias Point = SIMD3<Float>
    private let forceCPU: Bool

    init(forceCPU: Bool = false) { self.forceCPU = forceCPU }

    enum Failure: LocalizedError {
        case count, overlap, floor, walls

        var errorDescription: String? {
            switch self {
            case .count:
                return "Choose 6–100 overlapping photos of one room."
            case .overlap:
                return "Too few photos share a clear view. Move sideways between shots and include overlapping views across each corner."
            case .floor:
                return "Could not verify the floor plane. Include a wide area of textured floor from several positions."
            case .walls:
                return "Could not verify enough wall surfaces. Include the walls from floor to ceiling and avoid glare."
            }
        }
    }

    struct Measurement: Sendable {
        let evidence: RoomEvidence
        let frame: RoomPhotoFrame
    }

    func reconstruct(images: [URL], update: @escaping @Sendable (String, Double) async -> Void) async throws -> RoomEvidence {
        try await measure(images: images, review: false, update: update).measurement.evidence
    }

    func reconstructForReview(images: [URL], isMovie: Bool,
                              update: @escaping @Sendable (String, Double) async -> Void) async throws -> RecognizedRoom {
        let captured = try await measure(images: images, review: true) { stage, fraction in
            await update(stage, 0.88*fraction)
        }
        let fit = try RoomPlanFit.automatic(captured.measurement.evidence)
        let frame = captured.measurement.frame
        let samples = captured.surfaces
        let count = min(samples.count, 100_000)
        let cloud = (0..<count).map { i in
            let sample = samples[i*samples.count/count]
            return RoomRecognition.Surface(point: frame.point(sample.p), view: sample.view)
        }
        var recognition = try await RecognitionVision.analyze(cameras: captured.cameras, frame: frame,
            surfaces: cloud, fit: fit) { stage, fraction in await update(stage, 0.88 + 0.12*fraction) }
        recognition.isMovie = isMovie
        await update("Ready for review", 1)
        return RecognizedRoom(fit: fit, recognition: recognition)
    }

    private func measure(images: [URL], review: Bool,
                         update: @escaping @Sendable (String, Double) async -> Void) async throws
        -> (measurement: Measurement, cameras: [SurveyCamera], surfaces: [Surface]) {
        guard (6...100).contains(images.count) else { throw Failure.count }
        let solution = try await SurveyPoses().solve(images: images) { fraction in
            await update("Calibrating room photos", 0.4 * fraction)
        }
        try Task.checkCancellation()
        guard solution.reprojection <= 1.2 else { throw Failure.overlap }

        // Reuse the editor's exterior solver. Only small grayscale rasters
        // and depth maps are needed here. No texture archive or EXIF is kept.
        let files = FileManager.default
        let work = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: work, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: work) }
        func lumaURL(_ i: Int) -> URL { work.appendingPathComponent("luma-\(i)") }
        func depthURL(_ i: Int) -> URL { work.appendingPathComponent("depth-\(i)") }

        var cameras = [SurveyCamera]()
        for (i, original) in solution.cameras.enumerated() {
            try Task.checkCancellation()
            await update("Preparing calibrated views", 0.4 + 0.08 * Double(i) / Double(solution.cameras.count))
            let camera = try autoreleasepool { try Self.prepare(original, at: lumaURL(i)) }
            cameras.append(camera)
        }
        let choices = SurveyReconstruction.neighbors(cameras)
        let active = cameras.indices.filter { choices[$0].count >= 2 }
        guard active.count >= 6 else { throw Failure.overlap }
        let matcher = try StereoDepth(forceCPU: forceCPU)
        func luma(_ i: Int) throws -> SurveyLuma {
            SurveyLuma(width: cameras[i].width, height: cameras[i].height,
                       bytes: try Data(contentsOf: lumaURL(i), options: .alwaysMapped))
        }
        for (k, i) in active.enumerated() {
            try Task.checkCancellation()
            await update("Measuring depth · \(k+1) of \(active.count)", 0.48 + 0.40 * Double(k) / Double(active.count))
            try autoreleasepool {
                let peers = try choices[i].map { (cameras[$0], try luma($0)) }
                let values = try matcher.estimate(reference: cameras[i], image: luma(i), neighbors: peers)
                try values.withUnsafeBytes { try Data($0).write(to: depthURL(i)) }
            }
        }
        for i in cameras.indices { try? files.removeItem(at: lumaURL(i)) }
        await update("Checking surfaces across views", 0.88)
        let usable = Set(active)
        let peers = cameras.indices.map { i in usable.contains(i) ? choices[i].filter(usable.contains) : [] }
        func depth(_ i: Int) throws -> SurveyDepth {
            SurveyDepth(width: cameras[i].width, height: cameras[i].height,
                        bytes: try Data(contentsOf: depthURL(i), options: .alwaysMapped))
        }
        var surfaces = [Surface]()
        // The bounded lattice keeps real cross-checked vertices. Its winding
        // gives inward-facing normals, so table tops and ceilings are distinct.
        try SurveyFusion.fuse(cameras: cameras, neighbors: peers, load: depth,
                              emit: { Self.collect($0, into: &surfaces) }, preview: true)
        try Task.checkCancellation()
        await update("Finding the floor and walls", 0.96)
        let measurement = try Self.spatialEvidence(surfaces, centers: cameras.map(\.center),
                                                  forward: cameras.first?.rotation.transpose.columns.2)
        await update("Fitting the room", 1)
        return (measurement, review ? cameras : [], review ? surfaces : [])
    }

    private static func prepare(_ original: SurveyCamera, at url: URL) throws -> SurveyCamera {
        guard let source = CGImageSourceCreateWithURL(original.url as CFURL, nil) else { throw PoseError.image }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(640, max(original.width, original.height)),
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              min(image.width, image.height) >= 32, max(image.width, image.height) <= 640 else { throw PoseError.image }
        let w = image.width, h = image.height
        let sx = Float(w) / Float(original.width), sy = Float(h) / Float(original.height)
        let camera = SurveyCamera(url: original.url, width: w, height: h,
                                  fx: original.fx * sx, fy: original.fy * sy,
                                  cx: (original.cx + 0.5) * sx - 0.5, cy: (original.cy + 0.5) * sy - 0.5,
                                  center: original.center, rotation: original.rotation,
                                  near: original.near, far: original.far, radial: original.radial)
        let corrected = try SurveyOptics.rectified(image, camera: camera)
        guard let gray = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                   space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let data = gray.data else { throw PoseError.image }
        gray.draw(corrected, in: CGRect(x: 0, y: 0, width: w, height: h))
        try withExtendedLifetime(gray) {
            try Data(bytesNoCopy: data, count: w*h, deallocator: .none).write(to: url)
        }
        return camera
    }

    struct Surface {
        let p, normal: Point
        let view: Int
    }

    private static func collect(_ patch: SurveyPatch, into cloud: inout [Surface]) {
        var normals = [Point](repeating: .zero, count: patch.positions.count)
        for i in stride(from: 0, to: patch.indices.count, by: 3) {
            let a = Int(patch.indices[i]), b = Int(patch.indices[i+1]), c = Int(patch.indices[i+2])
            let u = patch.positions[b] - patch.positions[a]
            let v = patch.positions[c] - patch.positions[a]
            let normal = simd_cross(u, v)
            normals[a] += normal
            normals[b] += normal
            normals[c] += normal
        }
        for i in normals.indices where simd_length_squared(normals[i]) > 0 {
            cloud.append(Surface(p: patch.positions[i], normal: simd_normalize(normals[i]), view: patch.camera))
        }
    }

    private struct Plane {
        let up: Point
        let level: Float
    }

    /// Reject support concentrated on one line (e.g. a baseboard), or a
    /// small patch seen from a single viewpoint. Distances are normalized by
    /// the median range to the reconstructed surfaces throughout this fit.
    private static func plane(_ points: [Surface]) -> Plane? {
        guard points.count >= 36, Set(points.map(\.view)).count >= 3 else { return nil }
        let mean = points.reduce(Point.zero) { $0 + $1.p } / Float(points.count)
        var xx: Float = 0, xz: Float = 0, zz: Float = 0, xy: Float = 0, zy: Float = 0
        for s in points {
            let d = s.p - mean
            xx += d.x*d.x
            xz += d.x*d.z
            zz += d.z*d.z
            xy += d.x*d.y
            zy += d.z*d.y
        }
        let det = xx*zz - xz*xz
        guard det > 0.012 * Float(points.count) * (xx + zz) else { return nil }
        let a = (zz*xy - xz*zy) / det
        let b = (xx*zy - xz*xy) / det
        let up = simd_normalize(Point(-a, 1, -b))
        guard up.y > 0.92 else { return nil }
        return Plane(up: up, level: simd_dot(up, mean))
    }

    /// Fit a near-horizontal supporting plane. Penalize solutions cutting
    /// through the cloud so a large table cannot displace the floor.
    private static func floorPlane(_ cloud: [Surface]) throws -> Plane {
        let lower = cloud.filter { $0.normal.y > 0.68 && $0.p.y < -0.05 }
        guard lower.count >= 36 else { throw Failure.floor }
        let probes = stride(from: 0, to: cloud.count, by: max(1, cloud.count / 3000)).map { cloud[$0].p }
        let checks = stride(from: 0, to: lower.count, by: max(1, lower.count / 3000)).map { lower[$0].p }
        var seed: UInt64 = 471
        func sample() -> Point {
            seed = seed &* 6364136223846793005 &+ 1
            return lower[Int(seed >> 32) % lower.count].p
        }
        var best: Plane?
        var bestVotes = 0
        for attempt in 0..<384 {
            if attempt.isMultiple(of: 32) { try Task.checkCancellation() }
            let a = sample(), b = sample(), c = sample()
            var n = simd_cross(b-a, c-a)
            guard simd_length_squared(n) > 0.001 else { continue }
            n = simd_normalize(n)
            if n.y < 0 { n = -n }
            let h = simd_dot(n, a)
            guard n.y > 0.92, h < -0.08 else { continue }
            var votes = 0
            for p in checks where abs(simd_dot(p, n) - h) < 0.012 { votes += 1 }
            guard votes > bestVotes else { continue }
            var below = 0
            for p in probes where simd_dot(p, n) < h - 0.035 { below += 1 }
            guard below * 40 < probes.count else { continue }
            best = Plane(up: n, level: h)
            bestVotes = votes
        }
        guard var fit = best else { throw Failure.floor }
        for gate: Float in [0.018, 0.012, 0.008] {
            let good = lower.filter { abs(simd_dot(fit.up, $0.p) - fit.level) < gate }
            guard let refined = plane(good) else { throw Failure.floor }
            fit = refined
        }
        guard fit.level < -0.08 else { throw Failure.floor }
        return fit
    }

    /// The ceiling is optional. Only report it when independent downward
    /// patches span a plane parallel to the floor near the top of the room.
    private static func ceiling(_ cloud: [Surface], up: Point, path: [Point]) -> Float? {
        let upper = cloud.filter { simd_dot(up, $0.normal) < -0.7 && simd_dot(up, $0.p) > 0.05 }
        guard upper.count >= 36 else { return nil }
        let heights = upper.map { simd_dot(up, $0.p) }.sorted()
        var start = 0, best = 0, level: Float = 0
        for end in heights.indices {
            while heights[end] - heights[start] > 0.02 { start += 1 }
            if end - start + 1 > best {
                best = end - start + 1
                level = heights[(end + start) / 2]
            }
        }
        guard path.allSatisfy({ simd_dot(up, $0) < level - 0.02 }),
              let top = plane(upper.filter { abs(simd_dot(up, $0.p) - level) < 0.012 }),
              simd_dot(top.up, up) > 0.998 else { return nil }
        let above = cloud.lazy.filter { simd_dot(up, $0.p) > level + 0.035 }.count
        return above * 40 < cloud.count ? level : nil
    }

    static func evidence(_ surfaces: [Surface], centers: [Point], forward: Point? = nil) throws -> RoomEvidence {
        try spatialEvidence(surfaces, centers: centers, forward: forward).evidence
    }

    private static func spatialEvidence(_ surfaces: [Surface], centers: [Point], forward: Point?) throws -> Measurement {
        try Task.checkCancellation()
        guard centers.count >= 6, surfaces.count >= 300,
              centers.allSatisfy({ simd_length_squared($0).isFinite }),
              surfaces.allSatisfy({ simd_length_squared($0.p).isFinite && simd_length_squared($0.normal).isFinite })
        else { throw Failure.overlap }
        func median(_ values: [Float]) -> Float {
            let ordered = values.sorted()
            return (ordered[(ordered.count - 1) / 2] + ordered[ordered.count / 2]) * 0.5
        }
        let origin = Point(median(centers.map(\.x)), median(centers.map(\.y)), median(centers.map(\.z)))
        let radius = median(surfaces.map { simd_distance($0.p, origin) })
        guard radius.isFinite, radius > 0 else { throw Failure.overlap }
        let cloud = surfaces.map { Surface(p: ($0.p - origin)/radius, normal: $0.normal, view: $0.view) }
        let path = centers.map { ($0 - origin)/radius }
        let floor = try floorPlane(cloud)
        try Task.checkCancellation()
        let up = floor.up
        let heights = path.map { simd_dot(up, $0) - floor.level }
        guard heights.allSatisfy({ $0 > 0.04 }) else { throw Failure.floor }

        // 1.4 m conditions the downstream wall solver's inlier thresholds.
        // This provisional unit MUST be replaced by a reference in review.
        let scale = Float(1.4) / median(heights)
        let right = simd_normalize(simd_cross(up, Point(0,0,1)))
        let back = simd_cross(right, up)
        var evidence = RoomEvidence()
        evidence.floor = 0
        if let forward {
            let heading = FloorPoint(Double(simd_dot(right, forward)), Double(simd_dot(back, forward)))
            if simd_length(heading) > 0.1 { evidence.firstHeading = simd_normalize(heading) }
        }
        if let top = ceiling(cloud, up: up, path: path) {
            evidence.ceiling = Double((top - floor.level) * scale)
        }
        for p in path {
            evidence.path.append(Double(simd_dot(right, p) * scale))
            evidence.path.append(Double(simd_dot(back, p) * scale))
        }
        var occupied = Set<SIMD3<Int32>>()
        var walls = [Point]()
        for s in cloud where abs(simd_dot(s.normal, up)) < 0.72 {
            let p = Point(simd_dot(right, s.p), simd_dot(up, s.p) - floor.level, simd_dot(back, s.p)) * scale
            guard p.y > 0.06, p.y < Float(evidence.ceiling ?? 30) - 0.06,
                  simd_length_squared(p) < 60*60 else { continue }
            let cell = SIMD3<Int32>((p / 0.04).rounded(.down))
            if occupied.insert(cell).inserted { walls.append(p) }
        }
        guard walls.count >= 180 else { throw Failure.walls }
        let count = min(walls.count, 60_000)
        evidence.samples.reserveCapacity(3 * count)
        for i in 0..<count {
            let p = walls[i * walls.count / count]
            evidence.samples.append(Double(p.x))
            evidence.samples.append(Double(p.y))
            evidence.samples.append(Double(p.z))
        }
        let frame = RoomPhotoFrame(origin: origin, right: right, up: up, back: back,
                                   floor: floor.level, radius: radius, scale: scale)
        return Measurement(evidence: evidence, frame: frame)
    }
}

struct RecognizedRoom: Sendable {
    let fit: RoomPlanFit
    let recognition: RoomRecognition
}
