import CoreGraphics
import Foundation
import ImageIO
import SitefoldVision
import simd

enum PoseError: LocalizedError {
    case image, insufficient, disconnected, distortion, failed

    var errorDescription: String? {
        switch self {
        case .image:
            return "Could not decode a photo. Choose local images at least 128 pixels across and up to 64 MP."
        case .insufficient:
            return "Too few calibrated photos share a scene. Use six or more overlapping views from different positions."
        case .disconnected:
            return "The camera positions could not be verified. Move between shots, include adjoining walls and use different heights. Keep the same zoom."
        case .distortion:
            return "The lens fit is unstable. Try the main camera without digital zoom."
        case .failed:
            return "Could not calibrate this set on the device. Try a smaller set in Compact mode."
        }
    }
}

private struct CalibrationInput {
    let url: URL
    let size, proxy: SIMD2<Int>
}

private struct LensKey: Hashable {
    let equivalent: Int
    let physical: Int
    let aspect: Int
}

// The C callback runs synchronously on the actor's current task. Neither
// the context nor the luma buffer is retained by the vision library.
private final class PoseProgress: Sendable {
    let report: @Sendable (Double) async -> Void
    init(_ report: @escaping @Sendable (Double) async -> Void) { self.report = report }
}

private func notify(_ context: UnsafeMutableRawPointer?, _ stage: Int32, _ done: Int32, _ count: Int32) -> Int32 {
    if Task.isCancelled { return 1 }
    guard let context, count > 0 else { return 0 }
    let receiver = Unmanaged<PoseProgress>.fromOpaque(context).takeUnretainedValue()
    let x = Double(done) / Double(count)
    let progress = stage == 1 ? 0.3 + 0.10*x : stage == 2 ? 0.4 + 0.37*x : 0.77 + 0.22*x
    Task { await receiver.report(progress) }
    return 0
}

actor SurveyPoses {
    struct Result: Sendable {
        let cameras: [SurveyCamera]
        let warnings: [String]
        let reprojection: Double
    }

    /// The EXIF equivalent focal length is only a starting value. With no
    /// metadata the two-view and multi-view solvers estimate it from pixels.
    static func focal(width: Int, height: Int, equivalent: Double) -> Double {
        guard (10...240).contains(equivalent) else { return 0 }
        return hypot(Double(width), Double(height)) * equivalent / hypot(36.0, 24.0)
    }

    // Near-identical reimports cannot supply independent stereo evidence.
    // Compare baselines relative to scene depth since the scale is unknown.
    static func sameView(_ a: SurveyCamera, _ b: SurveyCamera) -> Bool {
        let depth = sqrt(min(a.near * a.far, b.near * b.far))
        return simd_distance(a.center, b.center) < 0.003 * depth
            && simd_dot(a.rotation.transpose.columns.2, b.rotation.transpose.columns.2) > 0.99
    }

    private static func add(_ url: URL, to job: UnsafeMutableRawPointer,
                            groups: inout [LensKey: Int32]) throws -> CalibrationInput {
        guard url.isFileURL,
              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = properties[kCGImagePropertyPixelWidth] as? Int,
              let h = properties[kCGImagePropertyPixelHeight] as? Int,
              min(w, h) >= 128, max(w, h) <= 16384, w * h <= 64_000_000 else { throw PoseError.image }
        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
        let size = (5...8).contains(orientation) ? SIMD2(h, w) : SIMD2(w, h)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(1600, max(w, h)),
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              max(image.width, image.height) <= 1600, min(image.width, image.height) >= 32,
              let gray = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                                   bytesPerRow: image.width, space: CGColorSpaceCreateDeviceGray(),
                                   bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let data = gray.data else { throw PoseError.image }
        gray.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let equiv = (exif?[kCGImagePropertyExifFocalLenIn35mmFilm] as? NSNumber)?.doubleValue ?? 0
        let physical = (exif?[kCGImagePropertyExifFocalLength] as? NSNumber)?.doubleValue ?? 0
        let start = focal(width: image.width, height: image.height, equivalent: equiv)
        let lens = LensKey(equivalent: start > 0 ? Int(equiv.rounded()) : 0,
                           physical: (0.1...2000).contains(physical) ? Int((physical * 10).rounded()) : 0,
                           aspect: Int((100 * Double(min(w, h)) / Double(max(w, h))).rounded()))
        if groups[lens] == nil { groups[lens] = Int32(groups.count) }
        let added = withExtendedLifetime(gray) {
            sf_append(job, data.assumingMemoryBound(to: UInt8.self), Int32(image.width), Int32(image.height),
                      Int32(gray.bytesPerRow), groups[lens]!, start)
        }
        guard added == 1 else { throw PoseError.failed }
        return CalibrationInput(url: url, size: size, proxy: SIMD2(image.width, image.height))
    }

    func solve(images: [URL], update: @escaping @Sendable (Double) async -> Void) async throws -> Result {
        guard (6...400).contains(images.count) else { throw PoseError.insufficient }
        guard let job = sf_create() else { throw PoseError.failed }
        defer { sf_destroy(job) }
        var groups = [LensKey: Int32]()
        var inputs = [CalibrationInput]()
        for (i, url) in images.enumerated() {
            try Task.checkCancellation()
            inputs.append(try autoreleasepool { try Self.add(url, to: job, groups: &groups) })
            await update(0.3 * Double(i+1) / Double(images.count))
        }
        try Task.checkCancellation()
        let callback = PoseProgress(update)
        let status = withExtendedLifetime(callback) {
            sf_estimate(job, notify, Unmanaged.passUnretained(callback).toOpaque())
        }
        if status == -1 { throw CancellationError() }
        if status < 0 { throw PoseError.failed }
        guard status == 1 else { throw PoseError.disconnected }
        var cameras = [SurveyCamera]()
        var sum = 0.0, measurements = 0.0
        var row = [Double](repeating: 0, count: 18)
        for (i, input) in inputs.enumerated() {
            try Task.checkCancellation()
            guard sf_camera(job, Int32(i), &row, 18) == 1, row.allSatisfy(\.isFinite) else { continue }
            func xyz(_ offset: Int) -> SIMD3<Float> {
                SIMD3(Float(row[offset]), Float(row[offset+1]), Float(row[offset+2]))
            }
            let rotation = simd_float3x3(rows: [xyz(0), xyz(3), xyz(6)])
            let w = input.size.x, h = input.size.y
            let fx = Float(row[12]) * Float(w) / Float(input.proxy.x)
            let fy = Float(row[12]) * Float(h) / Float(input.proxy.y)
            let camera = SurveyCamera(url: input.url, width: w, height: h, fx: fx, fy: fy,
                cx: Float(w-1)/2, cy: Float(h-1)/2, center: xyz(9), rotation: rotation,
                near: Float(row[14]), far: Float(row[15]), radial: Float(row[13]))
            if cameras.contains(where: { Self.sameView($0, camera) }) { continue }
            cameras.append(camera)
            sum += row[16] * row[16] * row[17]
            measurements += row[17]
        }
        guard cameras.count >= max(6, (images.count + 1) / 2), measurements >= 120 else {
            throw PoseError.disconnected
        }
        let error = sqrt(sum / measurements)
        var warnings = [String]()
        if cameras.count < images.count {
            warnings.append("Calibrated \(cameras.count) of \(images.count) photos. Check coverage around missing views.")
        }
        if error > 1 {
            warnings.append("Camera alignment is uncertain. Check the entrance, wall positions and roof edges.")
        }
        await update(1)
        return Result(cameras: cameras, warnings: warnings, reprojection: error)
    }
}

// Backward resampling maps each ideal pinhole pixel to the calibrated
// distorted source coordinate. The coefficient uses focal-normalized units.
enum SurveyOptics {
    static func rectified(_ image: CGImage, camera: SurveyCamera) throws -> CGImage {
        let w = image.width, h = image.height
        guard w == camera.width, h == camera.height, w >= 2, h >= 2, w <= 64000000 / h else {
            throw PoseError.image
        }
        if camera.radial == 0 { return image }
        let cx = camera.cx, cy = camera.cy
        let kx = camera.radial / (camera.fx * camera.fx)
        let ky = camera.radial / (camera.fy * camera.fy)
        let mx = max(cx, Float(w) - cx), my = max(cy, Float(h) - cy)
        let edge = 1 + kx*mx*mx + ky*my*my
        guard cx > 0, cy > 0, cx < Float(w), cy < Float(h), edge.isFinite, edge > 2.0/3, edge < 2,
              let space = CGColorSpace(name: CGColorSpace.sRGB) else { throw PoseError.distortion }
        let small = min(1, edge), large = max(1, edge)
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
                        let s = 1 + kx*dx*dx + ky*dy*dy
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
