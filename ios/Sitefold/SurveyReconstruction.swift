import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import simd

/// Geometry across all images uses a single world frame. Choose views by
/// projected image overlap and triangulation angle, independent of file order.
enum SurveyReconstruction {
    static func neighbors(_ cameras: [SurveyCamera]) -> [[Int]] {
        cameras.enumerated().map { index, a in
            var candidates = [(id: Int, score: Float, offset: SIMD3<Float>)]()
            let depth = sqrt(a.near * a.far)
            for (j, b) in cameras.enumerated() where j != index {
                let t = b.center - a.center
                let baseline = simd_length(t) / depth
                if baseline < 0.008 || baseline > 1.15 { continue }
                let r = b.rotation * a.rotation.transpose
                if r.columns.2.z < 0.45 { continue }
                let center = b.rotation * (-t)
                var overlap: Float = 0
                for y: Float in [0.2, 0.5, 0.8] {
                    for x: Float in [0.2, 0.5, 0.8] {
                        let ray = SIMD3<Float>((x * Float(a.width) - a.cx) / a.fx,
                                               (y * Float(a.height) - a.cy) / a.fy, 1)
                        let q = r * (ray * depth) + center
                        guard q.z > 0 else { continue }
                        let u = (q.x / q.z * b.fx + b.cx) / Float(b.width)
                        let v = (q.y / q.z * b.fy + b.cy) / Float(b.height)
                        if u > 0 && u < 1 && v > 0 && v < 1 { overlap += 1 }
                    }
                }
                let off = a.rotation * t
                let parallax = simd_length(SIMD2(off.x, off.y)) / depth
                guard overlap >= 3, parallax > 0.008 else { continue }
                let angle = min(1, parallax / 0.08) / (1 + 3 * abs(0.16 - parallax))
                candidates.append((j, overlap * angle * r.columns.2.z, simd_normalize(off)))
            }
            candidates.sort { $0.score == $1.score ? $0.id < $1.id : $0.score > $1.score }
            guard let first = candidates.first else { return [] }
            // Prefer a second baseline from another direction at comparable overlap.
            if let other = candidates.indices.dropFirst().first(where: {
                candidates[$0].score >= first.score * 0.5 && simd_dot(candidates[$0].offset, first.offset) < 0.6
            }) { candidates.swapAt(1, other) }
            return candidates.prefix(3).map(\.id)
        }
    }

    /// Keep one decoded photo in scope. Use the complete oriented pixel grid
    /// for both matching and texture, with no EXIF or original filenames.
    static func prepare(_ camera: SurveyCamera, luma: URL, texture: URL) throws {
        let w = camera.width, h = camera.height
        guard w > 0, h > 0, max(w, h) <= 16384, w * h <= 64_000_000,
              let source = CGImageSourceCreateWithURL(camera.url as CFURL, nil) else {
            throw SurveyError("Use source images up to 64 megapixels and 16,384 pixels per side.")
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(w, h),
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let original = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              original.width == w, original.height == h else {
            throw SurveyError("The original image could not be decoded at its calibrated dimensions.")
        }
        let image = try SurveyOptics.rectified(original, camera: camera)
        guard image.width == w, image.height == h,
              let gray = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                   space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let data = gray.data else { throw SurveyError("Not enough memory to prepare a full-size image.") }
        gray.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        try withExtendedLifetime(gray) {
            try Data(bytesNoCopy: data, count: w * h, deallocator: .none).write(to: luma)
        }
        try jpeg(image, texture, quality: 0.96)
    }

    static func jpeg(_ image: CGImage, _ url: URL, quality: Double) throws {
        guard let output = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw SurveyError("Could not create a local texture.") }
        let properties: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        CGImageDestinationAddImage(output, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(output) else { throw SurveyError("Could not write a texture. Check free space.") }
    }

    static func reconstruct(cameras: [SurveyCamera], photos: Int, warnings: [String], work: URL,
                            forceCPU: Bool = false, compact: Bool = false, reprojection: Double? = nil,
                            store: (SurveyArchive) throws -> Void = { try $0.commit() },
                            update: @escaping @Sendable (String, Double) async -> Void) async throws -> String {
        let total = cameras.count
        guard total >= 6, total <= photos, photos <= 400 else { throw PoseError.insufficient }
        let graph = neighbors(cameras)
        // Every stored depth must have two peers which also have depth maps.
        var active = Set(cameras.indices)
        while true {
            let previous = active
            active = previous.filter { i in graph[i].filter { previous.contains($0) }.count >= 2 }
            if previous.count == active.count { break }
        }
        guard active.count >= 6 else {
            throw SurveyError("Too few overlapping views with depth. Move between shots and include adjacent sides.")
        }
        let peers: [[Int]] = graph.enumerated().map { index, choices in
            active.contains(index) ? choices.filter { active.contains($0) } : []
        }
        let ids = active.sorted()
        var notices = warnings
        if ids.count < total { notices.append("Some camera views lacked two overlapping neighbours. Check coverage.") }
        let pixels = ids.reduce(0) { $0 + cameras[$1].width * cameras[$1].height }
        // 1 byte luma, 4 bytes depth, plus room for textures and mesh.
        let reserve = Int64(pixels) * 7 + 256 * 1024 * 1024
        if let available = try work.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            .volumeAvailableCapacityForImportantUsage, available < reserve {
            let needed = ByteCountFormatter.string(fromByteCount: reserve, countStyle: .file)
            throw SurveyError("Free at least \(needed) for depth maps and textures. Detailed geometry may need additional space.")
        }
        func lumaURL(_ i: Int) -> URL { work.appendingPathComponent("luma-\(i)") }
        func depthURL(_ i: Int) -> URL { work.appendingPathComponent("depth-\(i)") }
        func luma(_ i: Int) throws -> SurveyLuma {
            SurveyLuma(width: cameras[i].width, height: cameras[i].height,
                       bytes: try Data(contentsOf: lumaURL(i), options: .alwaysMapped))
        }
        func depth(_ i: Int) throws -> SurveyDepth {
            guard active.contains(i) else { return SurveyDepth(width: 0, height: 0, bytes: Data()) }
            let data = try Data(contentsOf: depthURL(i), options: .alwaysMapped)
            guard data.count == cameras[i].width * cameras[i].height * 4 else {
                throw SurveyError("A depth map is incomplete. Check free space.")
            }
            return SurveyDepth(width: cameras[i].width, height: cameras[i].height, bytes: data)
        }
        let archive = try SurveyArchive(work: work)
        for (k, i) in ids.enumerated() {
            try Task.checkCancellation()
            let label = compact ? "Preparing compact image" : "Preparing original"
            await update("\(label) \(k+1) of \(ids.count)", 0.2 + 0.10 * Double(k) / Double(ids.count))
            try autoreleasepool {
                try prepare(cameras[i], luma: lumaURL(i), texture: archive.image(i))
            }
        }
        let matcher = try StereoDepth(forceCPU: forceCPU)
        for (k, i) in ids.enumerated() {
            try Task.checkCancellation()
            let label = compact ? "Matching compact view" : "Matching full-resolution view"
            await update("\(label) \(k+1) of \(ids.count)", 0.3 + 0.55 * Double(k) / Double(ids.count))
            try autoreleasepool {
                let inputs = try peers[i].map { (cameras[$0], try luma($0)) }
                let depths = try matcher.estimate(reference: cameras[i], image: luma(i), neighbors: inputs)
                guard depths.count == cameras[i].width * cameras[i].height else {
                    throw SurveyError("Stereo did not return a full-size depth map.")
                }
                try depths.withUnsafeBytes { bytes in
                    guard let base = bytes.baseAddress else { throw PoseError.image }
                    try Data(bytesNoCopy: UnsafeMutableRawPointer(mutating: base), count: bytes.count,
                             deallocator: .none).write(to: depthURL(i))
                }
            }
        }
        for i in ids { try? FileManager.default.removeItem(at: lumaURL(i)) }
        await update("Combining depth maps and preserving edges", 0.85)
        try SurveyFusion.fuse(cameras: cameras, neighbors: peers, load: depth,
                              emit: { try archive.append($0) }, preview: false, progress: { i in
            let k = ids.firstIndex(of: i) ?? 0
            Task { await update("Fusing view \(k + 1) of \(ids.count)", 0.85 + 0.1 * Double(k) / Double(ids.count)) }
        })
        try Task.checkCancellation()
        await update("Building the alignment preview", 0.95)
        let preview = try SurveyPreview(images: ids, archive: archive)
        try SurveyFusion.fuse(cameras: cameras, neighbors: peers, load: depth,
                              emit: { try preview.append($0) }, preview: true)
        let detail = try archive.finish(cameras: cameras, selected: ids, compact: compact, reprojection: reprojection)
        let json = try preview.json(detail: detail, photos: photos, notices: notices, work: work)
        try archive.savePreview(json)
        try store(archive)
        return String(decoding: json, as: UTF8.self)
    }
}

final class SurveyPreview {
    private var positions = [Float]()
    private var indices = [UInt32]()
    private var uv = [UInt16]()
    private let atlas: CGContext
    private let edge = 3072
    private let tile: Int
    private var origins = [Int: SIMD2<Float>]()

    init(images: [Int], archive: SurveyArchive) throws {
        let side = Int(ceil(sqrt(Double(images.count))))
        tile = edge / max(1, side)
        guard let context = CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: edge * 4,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw SurveyError("Not enough memory for a preview.") }
        atlas = context
        for (slot, i) in images.enumerated() {
            try Task.checkCancellation()
            let x = slot % side * tile, y = slot / side * tile
            origins[i] = SIMD2(Float(x), Float(y))
            try autoreleasepool {
                let options: [CFString: Any] = [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceThumbnailMaxPixelSize: tile
                ]
                guard let source = CGImageSourceCreateWithURL(archive.image(i) as CFURL, nil),
                      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
                else { throw SurveyError("Could not read the texture for preview.") }
                context.draw(image, in: CGRect(x: x, y: y, width: tile, height: tile))
            }
        }
    }

    func append(_ patch: SurveyPatch) throws {
        guard !patch.indices.isEmpty else { return }
        guard let origin = origins[patch.camera], patch.positions.count == patch.uv.count,
              patch.positions.count + positions.count / 3 <= 400_000,
              patch.indices.count + indices.count <= 1_050_000 else {
            throw SurveyError("The alignment preview exceeded its memory budget.")
        }
        let base = UInt32(positions.count / 3)
        for p in patch.positions { positions.append(p.x); positions.append(p.y); positions.append(p.z) }
        func packed(_ v: Float) -> UInt16 { UInt16(clamping: Int((65535 * v / Float(edge)).rounded())) }
        for i in patch.indices {
            let t = patch.uv[Int(i)]
            indices.append(i + base)
            uv.append(packed(origin.x + 0.5 + t.x * Float(tile-1)))
            uv.append(packed(origin.y + 0.5 + (1 - t.y) * Float(tile-1)))
        }
    }

    func json(detail: SurveyDetail, photos: Int, notices: [String], work: URL) throws -> Data {
        guard !indices.isEmpty, let image = atlas.makeImage() else {
            throw SurveyError("No matching surface for alignment. Include clear views of adjoining walls.")
        }
        let file = work.appendingPathComponent("preview.jpg")
        try SurveyReconstruction.jpeg(image, file, quality: 0.86)
        func encode<T>(_ array: [T]) -> String { array.withUnsafeBytes { Data($0).base64EncodedString() } }
        struct Payload: Encodable {
            let positions, indices, uv, atlas: String
            let photos, skipped: Int
            let warnings: [String]
            let detail: SurveyDetail
        }
        let payload = Payload(positions: encode(positions), indices: encode(indices), uv: encode(uv),
                              atlas: "data:image/jpeg;base64," + (try Data(contentsOf: file)).base64EncodedString(),
                              photos: photos, skipped: photos - detail.views,
                              warnings: Array(notices.prefix(6)), detail: detail)
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        return try encoder.encode(payload)
    }
}
