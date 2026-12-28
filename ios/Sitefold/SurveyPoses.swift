import Foundation
import CoreGraphics
import simd
#if os(iOS) && !targetEnvironment(simulator)
import RealityKit
import ImageIO
import UniformTypeIdentifiers
#endif

enum PoseError: LocalizedError {
    case unsupported, image, insufficient, disconnected, distortion, failed(String)

    var errorDescription: String? {
        switch self {
        case .unsupported:
            return "This device cannot estimate camera positions for full-resolution processing."
        case .image:
            return "Could not read the full image and its orientation. Use local photos up to 64 megapixels and 16,384 pixels per side."
        case .insufficient:
            return "Too few calibrated photos share a scene. Include overlapping pictures from different positions and heights."
        case .disconnected:
            return "The camera groups do not agree. Select photos in capture order with more overlap across building corners."
        case .distortion:
            return "Could not rectify a lens calibration. Try the main camera without digital zoom."
        case .failed(let reason):
            return "Camera calibration failed. \(reason)"
        }
    }
}

// Geometry shared by device calibration and deterministic tests. A session
// has its own arbitrary origin, orientation and scale. Never concatenate its
// cameras with another session before finding a consistent similarity.
enum PoseGeometry {
    static func batches(count: Int, limit: Int) throws -> [Range<Int>] {
        guard (6...400).contains(count), limit >= 6 else { throw PoseError.insufficient }
        if count <= limit { return [0..<count] }
        let overlap = min(32, min(limit - 2, max(6, limit / 4)))
        var ranges: [Range<Int>] = []
        var start = 0
        while start < count {
            let end = min(start + limit, count)
            ranges.append(start..<end)
            if end == count { break }
            start = min(end - overlap, count - 6)
        }
        return ranges
    }

    struct Similarity {
        let scale: Float
        let rotation: simd_float3x3
        let shift: SIMD3<Float>
        let support: Int

        func apply(_ camera: SurveyCamera) -> SurveyCamera {
            SurveyCamera(url: camera.url, width: camera.width, height: camera.height,
                         fx: camera.fx, fy: camera.fy, cx: camera.cx, cy: camera.cy,
                         center: (rotation * camera.center) * scale + shift,
                         rotation: camera.rotation * rotation.transpose,
                         near: camera.near * scale, far: camera.far * scale,
                         distortion: camera.distortion, opticalCenter: camera.opticalCenter)
        }
    }

    // Matched camera orientations propose rotations even when the shared
    // positions lie on a straight street. Each baseline supplies a scale.
    static func register(_ incoming: [Int: SurveyCamera],
                         to established: [Int: SurveyCamera]) throws -> Similarity {
        let pairs = incoming.keys.sorted().compactMap { key -> (SurveyCamera, SurveyCamera)? in
            guard let a = incoming[key], let b = established[key], a.url == b.url else { return nil }
            return (a, b)
        }
        let n = pairs.count
        guard n >= 4 else { throw PoseError.disconnected }
        var distances: [Float] = []
        for i in pairs.indices {
            for j in 0..<i {
                distances.append(simd_distance(pairs[i].1.center, pairs[j].1.center))
            }
        }
        let span = distances.sorted()[distances.count / 2]
        guard span.isFinite, span > 1e-6 else { throw PoseError.disconnected }
        let tolerance = 0.06 * span
        let rotations = pairs.map { simd_quatf($0.1.rotation.transpose * $0.0.rotation).normalized }
        let needed = max(4, (3 * n + 4) / 5)
        func inliers(_ fit: Similarity) -> ([Int], Float) {
            var indices: [Int] = []
            var error: Float = 0
            let orientation = simd_quatf(fit.rotation)
            for i in pairs.indices {
                let (a, b) = pairs[i]
                let p = (fit.rotation * a.center) * fit.scale + fit.shift
                let d = simd_distance(p, b.center)
                // Bound both errors. A matching path traversed in the
                // opposite camera direction is not the same observation.
                let q = abs(simd_dot(rotations[i].vector, orientation.vector))
                if d <= tolerance, q >= 0.99939 { // cos(4 degrees / 2)
                    indices.append(i)
                    error += d / tolerance + max(0, 1 - q) * 1000
                }
            }
            return (indices, error)
        }
        var best: [Int] = []
        var loss = Float.infinity
        for i in pairs.indices {
            let r = simd_float3x3(rotations[i])
            let (a, b) = pairs[i]
            for j in pairs.indices where j != i {
                let local = pairs[j].0.center - a.center
                let target = pairs[j].1.center - b.center
                guard simd_length(target) >= span * 0.3 else { continue }
                guard simd_length_squared(local) > 0 else { continue }
                let s = simd_dot(target, r * local) / simd_length_squared(local)
                guard s.isFinite, s > 0 else { continue }
                let offset = b.center - (r * a.center) * s
                let candidate = Similarity(scale: s, rotation: r, shift: offset, support: 0)
                let (ids, score) = inliers(candidate)
                if ids.count > best.count || (ids.count == best.count && score < loss) {
                    best = ids
                    loss = score
                }
            }
        }
        guard best.count >= needed else { throw PoseError.disconnected }

        // Average quaternions on one hemisphere and least-squares fit the
        // scale and translation about the centroids of the consensus set.
        var sum = SIMD4<Float>.zero
        var a = SIMD3<Float>.zero
        var b = SIMD3<Float>.zero
        let pivot = rotations[best[0]].vector
        for i in best {
            let q = rotations[i].vector
            sum += simd_dot(q, pivot) < 0 ? -q : q
            a += pairs[i].0.center
            b += pairs[i].1.center
        }
        let r = simd_float3x3(simd_quatf(vector: simd_normalize(sum)))
        a /= Float(best.count)
        b /= Float(best.count)
        var numerator: Float = 0
        var denominator: Float = 0
        for i in best {
            let d = pairs[i].0.center - a
            numerator += simd_dot(r * d, pairs[i].1.center - b)
            denominator += simd_length_squared(d)
        }
        guard denominator > 0 else { throw PoseError.disconnected }
        let s = numerator / denominator
        guard s > 0, s.isFinite else { throw PoseError.disconnected }
        let result = Similarity(scale: s, rotation: r, shift: b - (r * a) * s, support: best.count)
        guard inliers(result).0.count >= needed else { throw PoseError.disconnected }
        return result
    }

    // RealityKit's pose transforms camera space (right, up, back) to
    // world space. Apply its inverse before switching to image axes.
    static func cameraRotation(_ q: simd_quatf) -> simd_float3x3 {
        let imageAxes = simd_float3x3(diagonal: SIMD3<Float>(1, -1, -1))
        return imageAxes * simd_float3x3(q.normalized).transpose
    }

    // Intrinsics are reported in calibration-image pixels. Preserve the
    // centre of each pixel when lifting back to the original sample grid.
    static func lift(_ k: simd_float3x3, from size: SIMD2<Int>, to original: SIMD2<Int>) -> SIMD4<Float>? {
        let fx = k.columns.0.x, fy = k.columns.1.y
        let cx = k.columns.2.x, cy = k.columns.2.y
        let width = Float(size.x), height = Float(size.y)
        let longest = max(width, height)
        guard width > 0, height > 0, original.x > 0, original.y > 0,
              fx > longest * 0.12, fx < longest * 20,
              fy > 0.8 * fx, fy < 1.25 * fx,
              abs(cx / width - 0.5) <= 0.17, abs(cy / height - 0.5) <= 0.17,
              abs(k.columns.1.x) < 0.01 * fx, abs(k.columns.2.z - 1) < 0.001 else { return nil }
        let sx = Float(original.x) / width, sy = Float(original.y) / height
        return SIMD4(fx * sx, fy * sy, (cx + 0.5) * sx - 0.5, (cy + 0.5) * sy - 0.5)
    }

    // Distances behind the lens, sky points, and sparse points outside the
    // image cannot set the disparity search interval for this view.
    static func depthRange(points: [SIMD3<Float>], center: SIMD3<Float>,
                           rotation: simd_float3x3, k: SIMD4<Float>,
                           width: Int, height: Int) -> (near: Float, far: Float)? {
        var depths: [Float] = []
        let w = Float(width), h = Float(height)
        for point in points {
            let v = rotation * (point - center)
            guard v.z > 1e-6, v.z.isFinite else { continue }
            let x = k.x * v.x / v.z + k.z
            let y = k.y * v.y / v.z + k.w
            if x >= 0, x < w, y >= 0, y < h { depths.append(v.z) }
        }
        guard depths.count >= 16 else { return nil }
        depths.sort()
        let first = depths.count / 100
        let low = depths[first] * 0.80
        let high = depths[depths.count - 1 - first] * 1.22
        guard high > low, high.isFinite else { return nil }
        return (low, high)
    }
}

// Apple describes radialLookupTable as a relative magnification taking
// distorted coordinates to rectified coordinates. For backward image
// resampling we need its inverse, not simply the negated magnification.
// https://developer.apple.com/documentation/realitykit/lensdistortiondata
enum SurveyOptics {
    static func inverse(_ table: [Float]) throws -> [Float] {
        guard table.count >= 2, table.count <= 65536 else { throw PoseError.distortion }
        let count = table.count - 1
        var last: Float = -1
        for (i, m) in table.enumerated() {
            let r = Float(i) / Float(count)
            let mapped = r * (1 + m)
            guard abs(m) < 0.6, mapped > last else { throw PoseError.distortion }
            if i > 0 {
                // Checking only knot locations misses folds between knots.
                // When the slope is negative, the minimum derivative of
                // r * (1 + m(r)) on this segment is at its upper endpoint.
                let delta = m - table[i - 1]
                guard 1 + m + Float(i) * delta > 0 else { throw PoseError.distortion }
            }
            last = mapped
        }
        let bins = 4096
        var result = [Float](repeating: 1 / (1 + table[0]), count: bins + 1)
        var segment = 0
        for i in 1...bins {
            let radius = Float(i) / Float(bins)
            if radius >= last {
                result[i] = 1 / (1 + table[count])
                continue
            }
            while segment + 1 < count,
                  Float(segment + 1) * (1 + table[segment + 1]) < radius * Float(count) {
                segment += 1
            }
            // Invert the continuous, piecewise-quadratic radius function.
            var lo: Float = 0, hi: Float = 1
            for _ in 0..<24 {
                let t = (lo + hi) / 2
                let m = table[segment] + t * (table[segment + 1] - table[segment])
                let y = (Float(segment) + t) * (1 + m) / Float(count)
                if y < radius { lo = t } else { hi = t }
            }
            result[i] = (Float(segment) + (lo + hi) * 0.5) / Float(count) / radius
        }
        return result
    }

    static func rectified(_ image: CGImage, camera: SurveyCamera) throws -> CGImage {
        let w = image.width, h = image.height
        guard w == camera.width, h == camera.height, w >= 2, h >= 2, w <= 64000000 / h else {
            throw PoseError.image
        }
        if camera.distortion.isEmpty || camera.distortion.allSatisfy({ $0 == 0 }) { return image }
        let scales = try inverse(camera.distortion)
        let cx = camera.opticalCenter.x, cy = camera.opticalCenter.y
        guard cx > 0, cy > 0, cx < Float(w), cy < Float(h),
              let space = CGColorSpace(name: CGColorSpace.sRGB) else { throw PoseError.distortion }
        let maxX = max(cx, Float(w) - cx), maxY = max(cy, Float(h) - cy)
        let normalized = Float(scales.count - 1) / sqrt(maxX * maxX + maxY * maxY)
        let small = scales.min()!, large = scales.max()!
        let format = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        func context(_ rows: Int) throws -> CGContext {
            guard let c = CGContext(data: nil, width: w, height: rows, bitsPerComponent: 8,
                                    bytesPerRow: 4 * w, space: space, bitmapInfo: format) else {
                throw PoseError.image
            }
            return c
        }
        let output = try context(h)
        guard let outputBytes = output.data else { throw PoseError.image }
        let dst = outputBytes.bindMemory(to: SIMD4<UInt8>.self, capacity: w * h)
        let fw = Float(w - 1), fh = Float(h - 1)
        // Keep only a source band in RGBA alongside the destination. Avoid a
        // full-frame displacement map or another 256 MB source buffer.
        for start in stride(from: 0, to: h, by: 256) {
            try Task.checkCancellation()
            try autoreleasepool {
                let end = min(start + 256, h)
                let y0 = Float(start) - cy, y1 = Float(end - 1) - cy
                let first = min(h - 2, max(0, Int(cy + min(small * y0, large * y0)) - 1))
                let limit = max(first + 2, min(h, Int(cy + max(small * y1, large * y1)) + 3))
                let rows = limit - first
                let band = try context(rows)
                guard let pixels = band.data,
                      let source = image.cropping(to: CGRect(x: 0, y: first, width: w, height: rows)) else {
                    throw PoseError.image
                }
                band.setBlendMode(.copy)
                band.draw(source, in: CGRect(x: 0, y: 0, width: w, height: rows))
                let src = pixels.bindMemory(to: SIMD4<UInt8>.self, capacity: w * rows)
                for y in start..<end {
                    let dy = Float(y) - cy
                    for x in 0..<w {
                        let dx = Float(x) - cx
                        let r = min(Float(scales.count - 1), sqrt(dx * dx + dy * dy) * normalized)
                        let i = min(Int(r), scales.count - 2)
                        let s = scales[i] + (r - Float(i)) * (scales[i + 1] - scales[i])
                        let u = max(0, min(fw, cx + dx * s))
                        let v = max(0, min(fh, cy + dy * s))
                        let ix = min(w - 2, Int(u)), iy = max(first, min(limit - 2, Int(v)))
                        let fx = u - Float(ix), fy = max(0, min(1, v - Float(iy)))
                        let j = (iy - first) * w + ix
                        let a = SIMD4<Float>(src[j]), b = SIMD4<Float>(src[j + 1])
                        let c = SIMD4<Float>(src[j + w]), d = SIMD4<Float>(src[j + w + 1])
                        let top = a + (b - a) * fx
                        let bottom = c + (d - c) * fx
                        let rgba = top + (bottom - top) * fy
                        dst[y * w + x] = SIMD4<UInt8>(rgba + SIMD4<Float>(repeating: 0.5))
                    }
                }
                withExtendedLifetime(band) {}
            }
        }
        guard let result = output.makeImage() else { throw PoseError.image }
        return result
    }
}

#if os(iOS) && !targetEnvironment(simulator)
@available(iOS 26.0, *)
actor SurveyPoses {
    private var active: PhotogrammetrySession?

    private struct Input {
        let id: Int
        let url: URL
        let original, proxy: SIMD2<Int>
    }

    private struct Solution {
        let cameras: [Int: SurveyCamera]
        let incomplete: Bool
    }

    func cancel() { active?.cancel() }

    func solve(images: [URL], work: URL, update: @escaping @Sendable (Double) async -> Void)
        async throws -> (cameras: [SurveyCamera], warnings: [String]) {
        guard PhotogrammetrySession.isSupported else { throw PoseError.unsupported }
        let limits = PhotogrammetrySession.limits
        let ranges = try PoseGeometry.batches(count: images.count,
                                              limit: min(120, limits.maximumNumberOfInputImages))
        let maxSide = min(4096, limits.maximumInputImageDimension)
        guard maxSide >= 256 else { throw PoseError.unsupported }
        var cameras = [Int: SurveyCamera]()
        var review = false, disagreements = false
        for (number, range) in ranges.enumerated() {
            try Task.checkCancellation()
            let folder = work.appendingPathComponent("poses-" + UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }
            let start = Double(number) / Double(ranges.count)
            let step = 1.0 / Double(ranges.count)
            var inputs = [String: Input]()
            for id in range {
                try Task.checkCancellation()
                let url = folder.appendingPathComponent(String(format: "camera-%04d.jpg", id))
                let input = try autoreleasepool {
                    try Self.prepare(id: id, original: images[id], to: url, maxSide: maxSide)
                }
                inputs[url.lastPathComponent] = input
                await update(start + 0.18 * step * Double(inputs.count) / Double(range.count))
            }
            let solved = try await calibrate(folder: folder, files: inputs) { fraction in
                await update(start + step * (0.18 + 0.82 * fraction))
            }
            review = review || solved.incomplete
            let batch = solved.cameras
            if number == 0 {
                cameras = batch
            } else {
                let fit = try PoseGeometry.register(batch, to: cameras)
                let shared = batch.keys.filter { cameras[$0] != nil }.count
                if fit.support < shared { disagreements = true }
                let previous = cameras.count
                for (id, camera) in batch where cameras[id] == nil {
                    cameras[id] = fit.apply(camera)
                }
                if previous == cameras.count { throw PoseError.disconnected }
            }
            await update(start + step)
        }
        try Task.checkCancellation()
        guard cameras.count >= 6 else { throw PoseError.insufficient }
        var warnings: [String] = []
        if cameras.count < images.count {
            warnings.append("Calibrated \(cameras.count) of \(images.count) photos. Check coverage around missing views.")
        }
        if review { warnings.append("Some photos did not stitch together. Check the building for gaps.") }
        if disagreements { warnings.append("Some shared camera positions differed between groups. Check joins around corners.") }
        return (cameras.keys.sorted().compactMap { cameras[$0] }, warnings)
    }

    // Only the camera solve sees a proxy. Baking orientation makes the
    // intrinsics, distortion and photo axes unambiguous for portrait shots.
    // The returned URL always identifies the untouched source file.
    private static func prepare(id: Int, original: URL, to url: URL, maxSide: Int) throws -> Input {
        guard original.isFileURL,
              let source = CGImageSourceCreateWithURL(original as CFURL, nil),
              let metadata = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = metadata[kCGImagePropertyPixelWidth] as? Int,
              let h = metadata[kCGImagePropertyPixelHeight] as? Int,
              min(w, h) >= 128, max(w, h) <= 16384, w <= 64_000_000 / h else { throw PoseError.image }
        let orientation = metadata[kCGImagePropertyOrientation] as? Int ?? 1
        let dimensions = (5...8).contains(orientation) ? SIMD2(h, w) : SIMD2(w, h)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(maxSide, max(w, h))
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let writer = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw PoseError.image }
        var properties: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.98,
                                           kCGImagePropertyOrientation: 1]
        if let exif = metadata[kCGImagePropertyExifDictionary] as? [CFString: Any] {
            var focal: [CFString: Any] = [:]
            focal[kCGImagePropertyExifFocalLength] = exif[kCGImagePropertyExifFocalLength]
            focal[kCGImagePropertyExifFocalLenIn35mmFilm] = exif[kCGImagePropertyExifFocalLenIn35mmFilm]
            properties[kCGImagePropertyExifDictionary] = focal
        }
        CGImageDestinationAddImage(writer, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(writer) else { throw PoseError.image }
        return Input(id: id, url: original, original: dimensions, proxy: SIMD2(image.width, image.height))
    }

    private func calibrate(folder: URL, files: [String: Input],
                           update: @escaping @Sendable (Double) async -> Void) async throws -> Solution {
        var config = PhotogrammetrySession.Configuration()
        config.isObjectMaskingEnabled = false
        config.ignoreBoundingBox = true
        let session = try PhotogrammetrySession(input: folder, configuration: config)
        active = session
        defer {
            if session.isProcessing { session.cancel() }
            active = nil
        }
        try Task.checkCancellation()
        // Stop at sparse camera calibration. No .modelFile or detail
        // request is part of the full-resolution pipeline.
        try session.process(requests: [.poses, .pointCloud])
        var estimates: PhotogrammetrySession.Poses?
        var samples = [SIMD3<Float>]()
        var incomplete = false
        var fraction: Double = 0
        for try await event in session.outputs {
            try Task.checkCancellation()
            switch event {
            case .requestProgress(_, let value):
                fraction = max(fraction, min(1, value))
                await update(fraction)
            case .requestComplete(_, .poses(let poses)):
                estimates = poses
            case .requestComplete(_, .pointCloud(let cloud)):
                // Range estimation needs a representative sparse sample,
                // independent of the number of dense pixels to be matched.
                let strideSize = max(1, (cloud.points.count + 49999) / 50000)
                samples = stride(from: 0, to: cloud.points.count, by: strideSize).map {
                    cloud.points[$0].position
                }
            case .stitchingIncomplete, .invalidSample, .skippedSample:
                incomplete = true
            case .requestError(_, let error):
                throw PoseError.failed(error.localizedDescription)
            case .processingCancelled:
                throw CancellationError()
            case .processingComplete:
                guard let estimates, !samples.isEmpty else { throw PoseError.insufficient }
                let cameras = try Self.cameras(estimates, files: files, points: samples)
                return Solution(cameras: cameras, incomplete: incomplete)
            default:
                break
            }
        }
        throw PoseError.insufficient
    }

    private static func cameras(_ poses: PhotogrammetrySession.Poses, files: [String: Input],
                                points: [SIMD3<Float>]) throws -> [Int: SurveyCamera] {
        let names = poses.urlsBySample
        var accepted = [Int: SurveyCamera]()
        for (id, pose) in poses.posesBySample {
            try Task.checkCancellation()
            // Sample IDs are opaque and can have holes. Never infer the
            // original photo from array order, file dates, or numeric ID.
            guard let url = names[id], let input = files[url.lastPathComponent],
                  let intrinsics = pose.intrinsics,
                  let k = PoseGeometry.lift(intrinsics, from: input.proxy, to: input.original) else { continue }
            guard accepted[input.id] == nil else { throw PoseError.disconnected }
            let w = input.original.x, h = input.original.y
            let rotation = PoseGeometry.cameraRotation(pose.rotation)
            guard let range = PoseGeometry.depthRange(points: points, center: pose.translation,
                                                       rotation: rotation, k: k, width: w, height: h) else { continue }
            var camera = SurveyCamera(url: input.url, width: w, height: h, fx: k.x, fy: k.y, cx: k.z, cy: k.w,
                                      center: pose.translation, rotation: rotation, near: range.near, far: range.far)
            if let lens = pose.lensDistortionData, !lens.radialLookupTable.isEmpty {
                camera.distortion = lens.radialLookupTable
                let sx = Float(w) / Float(input.proxy.x)
                let sy = Float(h) / Float(input.proxy.y)
                camera.opticalCenter = SIMD2((lens.center.x + 0.5) * sx - 0.5, (lens.center.y + 0.5) * sy - 0.5)
            }
            accepted[input.id] = camera
        }
        guard accepted.count >= 6 else { throw PoseError.insufficient }
        return accepted
    }
}
#endif
