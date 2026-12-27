import Foundation
import SceneKit
import ImageIO
import UniformTypeIdentifiers
import simd
#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

/// Converts only the private, locally generated .reduced RealityKit model.
/// Geometry stays in the reconstruction's Y-up frame until the plan fit.
enum PhotoMesh {
    enum Failure: LocalizedError {
        case model, texture, limit, samples

        var errorDescription: String? {
            switch self {
            case .model: return "The reconstruction did not yield a readable triangle mesh. Try more overlapping views."
            case .texture: return "Could not read the reconstructed surface texture. Try sharper photos in even light."
            case .limit: return "This model is too large for the editor. Reconstruct a smaller photo set."
            case .samples: return "Too few usable photographs. Include at least six overlapping views."
            }
        }
    }

    static func convert(url: URL, photoCount: Int, skipped: Int = 0, notices: [String] = []) throws -> String {
        try Task.checkCancellation()
        guard url.isFileURL, url.pathExtension.lowercased() == "usdz",
              let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              size > 0, size <= 512 * 1_024 * 1_024 else { throw Failure.model }
        let options: [SCNSceneSource.LoadingOption: Any] = [
            .convertToYUp: true,
            .overrideAssetURLs: true,
            .assetDirectoryURLs: [url.deletingLastPathComponent()]
        ]
        guard let scene = try? SCNScene(url: url, options: options) else { throw Failure.model }
        return try convert(scene: scene, package: url, photoCount: photoCount,
                           skipped: skipped, notices: notices)
    }

    static func convert(scene: SCNScene, package: URL? = nil, photoCount: Int,
                        skipped: Int = 0, notices: [String] = []) throws -> String {
        guard (6...120).contains(photoCount), skipped >= 0, skipped <= photoCount - 3 else {
            throw Failure.samples
        }
        var model = Surface()
        try model.append(scene.rootNode)
        guard !model.indices.isEmpty else { throw Failure.model }
        try Task.checkCancellation()
        let atlas = try Atlas(materials: model.materials, package: package)
        let uv = try model.atlasCoordinates(atlas)
        // The native capture view supplies short, fixed notices. Never include
        // filenames, image metadata, or diagnostic output from framework errors.
        let warnings = notices.filter {
            $0.count <= 500 && !$0.contains("/") && !$0.contains("\\")
        }.prefix(6)
        let payload = Payload(positions: encoded(model.positions), indices: encoded(model.indices),
                              uv: encoded(uv), atlas: "data:image/jpeg;base64," + atlas.jpeg.base64EncodedString(),
                              photos: photoCount, skipped: skipped, warnings: Array(warnings))
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        let json = try encoder.encode(payload)
        guard json.count <= 30 * 1_024 * 1_024 else { throw Failure.limit }
        return String(decoding: json, as: UTF8.self)
    }

    private struct Payload: Encodable {
        let positions, indices, uv, atlas: String
        let photos, skipped: Int
        let warnings: [String]
    }

    // All supported iOS and macOS architectures are little-endian. Use flat
    // scalar arrays so SIMD3's fourth padding component never crosses the bridge.
    private static func encoded<T: BitwiseCopyable>(_ values: [T]) -> String {
        values.withUnsafeBytes { Data($0).base64EncodedString() }
    }

    private struct Surface {
        var positions: [Float] = []
        var indices: [UInt32] = []
        var corners: [SIMD2<Float>] = []
        var runs: [(start: Int, material: Int)] = []
        var materials: [SCNMaterial] = []

        mutating func append(_ node: SCNNode) throws {
            try Task.checkCancellation()
            if node.isHidden { return }
            if let geometry = node.geometry {
                let matrix = node.simdWorldTransform * node.simdPivot.inverse
                try append(geometry, transform: matrix)
            }
            for child in node.childNodes { try append(child) }
        }

        mutating func append(_ geometry: SCNGeometry, transform: simd_float4x4) throws {
            guard let source = geometry.sources(for: .vertex).first else { throw Failure.model }
            let count = source.vectorCount
            let base = positions.count / 3
            guard count > 0, count <= 400_000 - base else { throw Failure.limit }
            let vertices = try PhotoMesh.components(source, width: 3)
            for i in stride(from: 0, to: vertices.count, by: 3) {
                let point = transform * SIMD4<Float>(vertices[i], vertices[i + 1], vertices[i + 2], 1)
                guard abs(point.x) < 100_000, abs(point.y) < 100_000,
                      abs(point.z) < 100_000 else { throw Failure.model }
                positions.append(point.x)
                positions.append(point.y)
                positions.append(point.z)
            }

            let mirrored = simd_determinant(transform) < 0
            let channels = geometry.sources(for: .texcoord)
            let paints = geometry.materials
            for (slot, element) in geometry.elements.enumerated() {
                try Task.checkCancellation()
                guard element.primitiveCount > 0 else { continue }
                guard !paints.isEmpty else { throw Failure.texture }
                let paint = paints[slot % paints.count]
                let channel = paint.diffuse.mappingChannel
                guard channels.indices.contains(channel),
                      channels[channel].vectorCount == count else { throw Failure.texture }
                let stream = try PhotoMesh.components(channels[channel], width: 2)
                let matrix = paint.diffuse.contentsTransform
                let material = materials.firstIndex { $0 === paint } ?? materials.count
                if material == materials.count {
                    guard material < 16 else { throw Failure.limit }
                    materials.append(paint)
                }
                runs.append((indices.count, material))
                let triangles = try PhotoMesh.triangles(element, vertexCount: count,
                                                        capacity: 350_000 - indices.count / 3)
                for i in triangles.indices {
                    let k = mirrored && i % 3 != 0 ? (i % 3 == 1 ? i + 1 : i - 1) : i
                    let index = triangles[k]
                    let u = stream[index * 2], v = stream[index * 2 + 1]
                    let x = u * Float(matrix.m11) + v * Float(matrix.m21) + Float(matrix.m41)
                    let y = u * Float(matrix.m12) + v * Float(matrix.m22) + Float(matrix.m42)
                    guard x.isFinite, y.isFinite else { throw Failure.texture }
                    indices.append(UInt32(base + index))
                    // SceneKit samples images from the top left. The editor uses
                    // bottom-left UV coordinates, one pair for each face corner.
                    corners.append(SIMD2<Float>(min(1, max(0, x)), min(1, max(0, 1 - y))))
                }
            }
        }

        func atlasCoordinates(_ atlas: Atlas) throws -> [UInt16] {
            var output: [UInt16] = []
            output.reserveCapacity(corners.count * 2)
            for (i, run) in runs.enumerated() {
                try Task.checkCancellation()
                let end = i + 1 < runs.count ? runs[i + 1].start : corners.count
                let rect = atlas.rectangles[run.material]
                for point in corners[run.start..<end] {
                    let u = rect.minX + CGFloat(point.x) * rect.width
                    let v = rect.minY + CGFloat(point.y) * rect.height
                    output.append(UInt16(clamping: Int((u * 65_535).rounded())))
                    output.append(UInt16(clamping: Int((v * 65_535).rounded())))
                }
            }
            return output
        }
    }

    private static func components(_ source: SCNGeometrySource, width: Int) throws -> [Float] {
        let count = source.vectorCount, offset = source.dataOffset
        let size = source.bytesPerComponent, data = source.data
        let components = source.componentsPerVector
        guard count > 0, count <= 400_000, offset >= 0, (width...4).contains(components),
              source.usesFloatComponents, [2, 4, 8].contains(size) else { throw Failure.model }
        let stride = source.dataStride > 0 ? source.dataStride : components * size
        guard stride >= width * size, offset <= data.count - width * size,
              count - 1 <= (data.count - offset - width * size) / stride else { throw Failure.model }
        return data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> [Float] in
            var result: [Float] = []
            result.reserveCapacity(count * width)
            for i in 0..<count {
                for j in 0..<width {
                    let p = offset + i * stride + j * size
                    switch size {
                    case 8: result.append(Float(raw.loadUnaligned(fromByteOffset: p, as: Double.self)))
                    case 4: result.append(raw.loadUnaligned(fromByteOffset: p, as: Float.self))
                    default:
                        let bits = raw.loadUnaligned(fromByteOffset: p, as: UInt16.self)
                        // Support half-float attributes on Intel Mac test hosts too.
                        let exp = Int((bits >> 10) & 31)
                        let sign: FloatingPointSign = bits & 0x8000 == 0 ? .plus : .minus
                        let fraction = Float(bits & 1023) / 1024
                        let value = Float(sign: sign, exponent: max(exp, 1) - 15,
                                          significand: fraction + (exp == 0 ? 0 : 1))
                        result.append(exp == 31 ? .nan : value)
                    }
                }
            }
            return result
        }
    }

    private static func triangles(_ element: SCNGeometryElement, vertexCount: Int, capacity: Int) throws -> [Int] {
        let data = element.data, size = element.bytesPerIndex, count = element.primitiveCount
        guard count <= capacity else { throw Failure.limit }
        guard [1, 2, 4].contains(size), data.count % size == 0 else { throw Failure.model }
        return try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> [Int] in
            let length = raw.count / size
            func value(_ i: Int) throws -> Int {
                guard i < length else { throw Failure.model }
                switch size {
                case 1: return Int(raw[i])
                case 2: return Int(raw.loadUnaligned(fromByteOffset: i * 2, as: UInt16.self))
                default: return Int(raw.loadUnaligned(fromByteOffset: i * 4, as: UInt32.self))
                }
            }
            var output: [Int] = []
            output.reserveCapacity(count * 3)
            func triangle(_ a: Int, _ b: Int, _ c: Int) throws {
                guard max(a, b, c) < vertexCount else { throw Failure.model }
                if a == b || a == c || b == c { return }
                guard output.count / 3 < capacity else { throw Failure.limit }
                output.append(a)
                output.append(b)
                output.append(c)
            }
            switch element.primitiveType {
            case .triangles:
                for i in stride(from: 0, to: count * 3, by: 3) {
                    try triangle(value(i), value(i + 1), value(i + 2))
                }
            case .triangleStrip:
                for i in 0..<count {
                    try triangle(value(i + i % 2), value(i + 1 - i % 2), value(i + 2))
                }
            case .polygon:
                // Face counts are packed first, followed by their index runs.
                var offset = count
                for i in 0..<count {
                    let n = try value(i)
                    guard n >= 3, n <= length - offset, n <= vertexCount else { throw Failure.model }
                    for j in 2..<n { try triangle(value(offset), value(offset + j - 1), value(offset + j)) }
                    offset += n
                }
            default: throw Failure.model
            }
            return output
        }
    }

    private struct Atlas {
        let rectangles: [CGRect]
        let jpeg: Data

        init(materials: [SCNMaterial], package: URL?) throws {
            guard !materials.isEmpty else { throw Failure.texture }
            let side = Int(ceil(sqrt(Double(materials.count))))
            let tile = 4096 / side
            var archive: TextureArchive?
            func image(for material: SCNMaterial) throws -> CGImage {
                if let value = material.diffuse.contents {
                    #if os(iOS)
                    if let image = (value as? UIImage)?.cgImage { return image }
                    #elseif os(macOS)
                    if let image = (value as? NSImage)?.cgImage(forProposedRect: nil, context: nil,
                                                                hints: nil) { return image }
                    #endif
                    if CFGetTypeID(value as CFTypeRef) == CGImage.typeID { return value as! CGImage }
                    if let data = value as? Data, let image = Self.decode(data, maximum: tile) { return image }
                }
                // USDZ loaders can leave a virtual asset path instead of an
                // image. Resolve only stored entries of our own model file.
                guard let package else { throw Failure.texture }
                if archive == nil { archive = try TextureArchive(package) }
                let contents = material.diffuse.contents
                let hint = (contents as? URL)?.absoluteString ?? (contents as? String)
                guard let data = archive?.texture(hint: hint),
                      let image = Self.decode(data, maximum: tile) else { throw Failure.texture }
                return image
            }

            var rects: [CGRect] = []
            let output: CGImage
            let first = try image(for: materials[0])
            if side == 1, max(first.width, first.height) <= tile {
                output = first
                rects.append(CGRect(x: 0, y: 0, width: 1, height: 1))
            } else {
                let edge = tile * side
                guard let color = CGColorSpace(name: CGColorSpace.sRGB),
                      let context = CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8,
                                              bytesPerRow: edge * 4, space: color,
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
                else { throw Failure.texture }
                context.interpolationQuality = .high
                for (i, material) in materials.enumerated() {
                    try Task.checkCancellation()
                    try autoreleasepool {
                        let map: CGImage
                        if i == 0 { map = first } else { map = try image(for: material) }
                        let x = i % side * tile, y = i / side * tile
                        context.draw(map, in: CGRect(x: x, y: y, width: tile, height: tile))
                        // Keep bilinear samples inside their own tile.
                        let scale = 1 / CGFloat(edge)
                        rects.append(CGRect(x: (CGFloat(x) + 0.5) * scale, y: (CGFloat(y) + 0.5) * scale,
                                            width: CGFloat(tile - 1) * scale, height: CGFloat(tile - 1) * scale))
                    }
                }
                guard let result = context.makeImage() else { throw Failure.texture }
                output = result
            }
            rectangles = rects
            jpeg = try Self.encode(output)
        }

        static func decode(_ data: Data, maximum: Int) -> CGImage? {
            guard data.count <= 96 * 1_024 * 1_024,
                  let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maximum
            ]
            return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        }

        static func encode(_ image: CGImage) throws -> Data {
            for quality in [0.91, 0.78, 0.62] {
                try Task.checkCancellation()
                let result = NSMutableData()
                guard let sink = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString,
                                                                  1, nil) else { throw Failure.texture }
                let options: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
                CGImageDestinationAddImage(sink, image, options as CFDictionary)
                guard CGImageDestinationFinalize(sink) else { throw Failure.texture }
                if result.length < 13_499_970 { return result as Data }
            }
            throw Failure.limit
        }
    }

    /// USDZ entries are stored uncompressed. Read the central directory so a
    /// package that uses data descriptors also works. No paths are extracted.
    private struct TextureArchive {
        private let bytes: Data
        private let maps: [String: Range<Int>]

        init(_ url: URL) throws {
            guard let data = try? Data(contentsOf: url, options: .mappedIfSafe), data.count >= 22
            else { throw Failure.texture }
            bytes = data
            maps = try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> [String: Range<Int>] in
                func word(_ i: Int) -> Int { Int(raw.loadUnaligned(fromByteOffset: i, as: UInt16.self)) }
                func dword(_ i: Int) -> Int { Int(raw.loadUnaligned(fromByteOffset: i, as: UInt32.self)) }
                let tail = stride(from: raw.count - 22, through: max(0, raw.count - 65557), by: -1)
                guard let end = tail.first(where: { dword($0) == 0x06054b50 && $0 + 22 + word($0 + 20) == raw.count }),
                      word(end + 10) <= 1024 else { throw Failure.texture }
                var entry = dword(end + 16)
                var images: [String: Range<Int>] = [:]
                for _ in 0..<word(end + 10) {
                    guard entry + 46 <= end, dword(entry) == 0x02014b50 else { throw Failure.texture }
                    let nameEnd = entry + 46 + word(entry + 28)
                    let next = nameEnd + word(entry + 30) + word(entry + 32)
                    guard next <= end else { throw Failure.texture }
                    let name = String(decoding: raw[(entry + 46)..<nameEnd], as: UTF8.self).lowercased()
                    let ext = (name as NSString).pathExtension
                    if ["jpg", "jpeg", "png", "heic", "heif"].contains(ext) {
                        let local = dword(entry + 42)
                        guard word(entry + 10) == 0, word(entry + 8) & 1 == 0,
                              local + 30 <= end, dword(local) == 0x04034b50 else { throw Failure.texture }
                        let start = local + 30 + word(local + 26) + word(local + 28)
                        let size = dword(entry + 20)
                        guard size <= 96 * 1_024 * 1_024, start + size <= end else { throw Failure.texture }
                        images[name] = start..<(start + size)
                    }
                    entry = next
                }
                return images
            }
        }

        func texture(hint: String?) -> Data? {
            let path = (hint?.removingPercentEncoding ?? hint ?? "").lowercased()
            let matches = maps.keys.filter { path.contains($0) }
            if matches.count == 1, let name = matches.first, let range = maps[name] {
                return bytes.subdata(in: range)
            }
            let candidates = maps.keys.filter { name in
                let leaf = (name as NSString).lastPathComponent
                return ["basecolor", "base_color", "diffuse", "albedo"].contains(where: { leaf.contains($0) })
            }
            let choices = maps.count == 1 ? Array(maps.keys) : candidates
            guard choices.count == 1, let name = choices.first, let range = maps[name] else { return nil }
            return bytes.subdata(in: range)
        }
    }
}
