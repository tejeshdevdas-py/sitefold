import Foundation
import simd

/// Both matrices are row-major. The captured mesh stays in its original
/// frame. The adjustment includes any orientation chosen during review.
struct SurveyPlacement: Decodable, Sendable {
    let id: UUID
    let fit, adjustment, bounds: [Float]
    let roof, textures: Bool
    let sections: [SurveyPlacement.Section]

    struct Section: Decodable, Sendable {
        let low, high: Float
        let walls: [[Float]]
    }

    func validate() throws {
        for m in [fit, adjustment] {
            guard m.count == 16, m.allSatisfy({ $0.isFinite && abs($0) < 1e7 }),
                  m[12...] == [0, 0, 0, 1] else { throw SurveyError("Invalid exterior transform.") }
        }
        guard bounds.count == 5, bounds.allSatisfy({ $0.isFinite && abs($0) < 1e6 }),
              bounds[2...].allSatisfy({ $0 > 0 && $0 <= 1000 }) else {
            throw SurveyError("Invalid building dimensions.")
        }
        let invalid = SurveyError("Invalid exterior wall sections.")
        guard (1...50).contains(sections.count) else { throw invalid }
        var samples = 0
        for section in sections {
            guard section.low >= 0, section.high > section.low, section.high <= 1000,
                  section.walls.count <= 50_000 else { throw invalid }
            for wall in section.walls {
                guard wall.count == 5, wall.allSatisfy({ $0.isFinite && abs($0) < 1e6 }),
                      wall[4] > 0, wall[4] <= 2000,
                      abs(wall[2] * wall[2] + wall[3] * wall[3] - 1) < 0.001 else { throw invalid }
                samples += 1 + Int(ceil(wall[4] * 2))
                guard samples <= 200_000 else { throw invalid }
            }
        }
    }

    private func transform(_ m: [Float], _ p: SIMD3<Float>) -> SIMD3<Float> {
        SIMD3<Float>(
            m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3],
            m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7],
            m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11])
    }

    func fitted(_ p: SIMD3<Float>) -> SIMD3<Float> { transform(fit, p) }
    func adjusted(_ p: SIMD3<Float>) -> SIMD3<Float> { transform(adjustment, p) }

    func keep(_ a: SIMD3<Float>, _ b: SIMD3<Float>, _ c: SIMD3<Float>) -> Bool {
        let w = max(bounds[2], bounds[3])
        let margin = max(2.5, min(10, w * 0.24))
        let lo = simd_min(a, simd_min(b, c)), hi = simd_max(a, simd_max(b, c))
        return lo.x >= bounds[0] - margin && hi.x <= bounds[0] + bounds[2] + margin
            && lo.z >= bounds[1] - margin && hi.z <= bounds[1] + bounds[3] + margin
            && lo.y >= -0.45 && hi.y <= bounds[4] + max(4, w) && hi.y >= 0.06
            && (hi.y >= 0.22 || hi.y - lo.y >= 0.035)
            && (roof || (a.y + b.y + c.y) / 3 <= bounds[4] - 0.045)
    }
}

/// Match clearWallCores in nativeSurface.js. Index once for the whole archive,
/// keeping wall order for vertices equidistant from two exposed segments.
private struct WallIndex {
    private struct Level {
        let section: SurveyPlacement.Section
        var cells = [SIMD2<Int>: [Int]]()
    }
    private let levels: [Level]

    init(_ placement: SurveyPlacement) throws {
        try placement.validate()
        levels = try placement.sections.map { section in
            var level = Level(section: section)
            for (id, w) in section.walls.enumerated() {
                let count = Int(ceil(w[4] * 2))
                var previous: SIMD2<Int>?
                for j in 0...count {
                    let t = w[4] * Float(j) / Float(count)
                    let x = Int(floor(w[0] - w[3] * t)), z = Int(floor(w[1] + w[2] * t))
                    let cell = SIMD2(x, z)
                    if cell == previous { continue }
                    previous = cell
                    for l in (x - 1)...(x + 1) {
                        for m in (z - 1)...(z + 1) {
                            let key = SIMD2(l, m)
                            if level.cells[key]?.last == id { continue }
                            guard (level.cells[key]?.count ?? 0) < 512 else {
                                throw SurveyError("Too many overlapping exterior walls.")
                            }
                            level.cells[key, default: []].append(id)
                        }
                    }
                }
            }
            return level
        }
    }

    func clear(_ p: SIMD3<Float>) -> SIMD3<Float> {
        guard let level = levels.first(where: { p.y >= $0.section.low - 0.01 && p.y < $0.section.high + 0.01 }),
              let nearby = level.cells[SIMD2(Int(floor(p.x)), Int(floor(p.z)))] else { return p }
        var best = Float.infinity, result = p
        for id in nearby {
            let w = level.section.walls[id]
            let x = p.x - w[0], z = p.z - w[1]
            let offset = x * w[2] + z * w[3]
            let t = z * w[2] - x * w[3]
            let gap = max(0, -t, t - w[4])
            let distance = gap * gap + offset * offset
            guard gap <= 0.08, offset >= -0.18, offset <= 0.085, distance < best else { continue }
            best = distance
            result.x = p.x + w[2] * (0.085 - offset)
            result.z = p.z + w[3] * (0.085 - offset)
        }
        return result
    }
}

/// Append the full exterior to the actual editor's interior GLB. The file
/// never goes through a web view. Large models use external glTF buffers.
final class SurveyExport {
    private typealias Object = [String: Any]
    private var json: Object
    private var views, accessors, materials, images, textures: [Object]
    private var primitives = [Object]()
    private var cameraMaterials = [Int: Int]()
    private let folder: URL
    private var sink: FileHandle?
    private var lengths = [Int]()
    private var total = 0

    private init(interior: Data, folder: URL) throws {
        self.folder = folder
        func word(_ p: Int) -> Int {
            interior.withUnsafeBytes { Int($0.loadUnaligned(fromByteOffset: p, as: UInt32.self)) }
        }
        let invalid = SurveyError("Could not read the measured building geometry.")
        guard interior.count >= 28, word(0) == 0x46546C67, word(4) == 2, word(8) == interior.count,
              word(16) == 0x4E4F534A else { throw invalid }
        let end = 20 + word(12)
        guard end + 8 <= interior.count, word(end + 4) == 0x004E4942,
              end + 8 + word(end) == interior.count,
              let doc = try JSONSerialization.jsonObject(with: interior[20..<end]) as? Object,
              (doc["buffers"] as? [Object])?.count == 1 else { throw invalid }
        json = doc
        views = doc["bufferViews"] as? [Object] ?? []
        accessors = doc["accessors"] as? [Object] ?? []
        materials = doc["materials"] as? [Object] ?? []
        images = doc["images"] as? [Object] ?? []
        textures = doc["textures"] as? [Object] ?? []
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        _ = try write(Data(interior[(end + 8)...]), view: false)
    }

    // Bound a single external buffer to one GiB even when the complete
    // building is too large for GLB's unsigned 32-bit length.
    private func write(_ bytes: Data, view: Bool = true, stride: Int? = nil, target: Int? = nil) throws -> Int {
        let padded = (bytes.count + 3) & ~3
        if sink == nil || (lengths.last ?? 0) + padded > 1_073_741_824 {
            try sink?.close()
            let next = folder.appendingPathComponent("part-\(lengths.count).bin")
            try Data().write(to: next)
            sink = try FileHandle(forWritingTo: next)
            lengths.append(0)
        }
        let part = lengths.count - 1
        var item: Object = ["buffer": part, "byteOffset": lengths[part], "byteLength": bytes.count]
        if let stride { item["byteStride"] = stride }
        if let target { item["target"] = target }
        try sink?.write(contentsOf: bytes)
        if padded > bytes.count { try sink?.write(contentsOf: Data(count: padded - bytes.count)) }
        lengths[part] += padded
        total += padded
        if view { views.append(item) }
        return views.count - 1
    }

    private func material(_ camera: Int, archive: URL, include: Bool) throws -> Int {
        let key = include ? camera : -1
        if let found = cameraMaterials[key] { return found }
        var paint: Object = ["metallicFactor": 0, "roughnessFactor": 1]
        if include {
            let url = archive.appendingPathComponent("color-\(camera).jpg")
            let index = try write(Data(contentsOf: url, options: .mappedIfSafe))
            paint["baseColorTexture"] = ["index": textures.count]
            textures.append(["source": images.count])
            images.append(["mimeType": "image/jpeg", "bufferView": index])
        } else {
            paint["baseColorFactor"] = [0.79, 0.77, 0.73, 1]
        }
        let id = materials.count
        materials.append(["pbrMetallicRoughness": paint, "doubleSided": true])
        cameraMaterials[key] = id
        return id
    }

    private func append(_ part: SurveyManifest.Part, from file: FileHandle,
                        placement: SurveyPlacement, walls: WallIndex, archive: URL) throws {
        let v = part.vertices, n = part.indices
        guard v > 0, n > 0, n % 3 == 0, v < 5_000_000, n < 30_000_000,
              let vb = try file.read(upToCount: v * 20), vb.count == v * 20,
              let ib = try file.read(upToCount: n * 4), ib.count == n * 4 else {
            throw SurveyError("A local mesh tile is missing or damaged.")
        }
        var points = [SIMD3<Float>]()
        points.reserveCapacity(v)
        var packed = [Float]()
        var faces = [UInt32]()
        var ids = [Int](repeating: -1, count: v)
        var low = SIMD3<Float>(repeating: .infinity), high = -low
        let textured = placement.textures
        try vb.withUnsafeBytes { (vertices: UnsafeRawBufferPointer) in
            func value(_ i: Int) -> Float { vertices.loadUnaligned(fromByteOffset: i * 4, as: Float.self) }
            for i in 0..<v {
                let j = i * 5
                let fitted = placement.fitted(SIMD3<Float>(value(j), value(j+1), value(j+2)))
                guard fitted.x.isFinite, fitted.y.isFinite, fitted.z.isFinite else {
                    throw SurveyError("Invalid mesh vertex.")
                }
                points.append(fitted)
            }
            try ib.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
                func index(_ i: Int) -> Int { Int(raw.loadUnaligned(fromByteOffset: i * 4, as: UInt32.self)) }
                func appendPoint(_ i: Int) {
                    if ids[i] < 0 {
                        let p = placement.adjusted(walls.clear(points[i]))
                        ids[i] = packed.count / (textured ? 5 : 3)
                        packed.append(p.x)
                        packed.append(p.y)
                        packed.append(p.z)
                        low = simd_min(low, p)
                        high = simd_max(high, p)
                        if textured {
                            packed.append(value(i * 5 + 3))
                            packed.append(value(i * 5 + 4))
                        }
                    }
                    faces.append(UInt32(ids[i]))
                }
                for i in stride(from: 0, to: n, by: 3) {
                    let a = index(i), b = index(i + 1), c = index(i + 2)
                    guard a < v, b < v, c < v else { throw SurveyError("Invalid mesh vertex.") }
                    if placement.keep(points[a], points[b], points[c]) {
                        appendPoint(a)
                        appendPoint(b)
                        appendPoint(c)
                    }
                }
            }
        }
        guard !faces.isEmpty else { return }
        let paint = try material(part.camera, archive: archive, include: textured)
        let count = packed.count / (textured ? 5 : 3)
        let buffer = try packed.withUnsafeBytes { try write(Data($0), stride: textured ? 20 : 12, target: 34962) }
        var attributes = ["POSITION": accessors.count]
        accessors.append(["type": "VEC3", "componentType": 5126, "count": count, "bufferView": buffer,
                          "min": [low.x, low.y, low.z], "max": [high.x, high.y, high.z]])
        if textured {
            attributes["TEXCOORD_0"] = accessors.count
            accessors.append(["type": "VEC2", "componentType": 5126, "count": count,
                              "bufferView": buffer, "byteOffset": 12])
        }
        let indices = try faces.withUnsafeBytes { try write(Data($0), target: 34963) }
        primitives.append(["attributes": attributes, "indices": accessors.count, "material": paint])
        accessors.append(["type": "SCALAR", "componentType": 5125, "count": faces.count, "bufferView": indices])
    }

    private func finish(output: URL, splitAt: Int) throws -> URL {
        try sink?.close()
        var nodes = json["nodes"] as? [Object] ?? []
        var meshes = json["meshes"] as? [Object] ?? []
        let scene = json["scene"] as? Int ?? 0
        guard !primitives.isEmpty else {
            throw SurveyError("No detailed surfaces inside the measured extent. Check the alignment.")
        }
        guard var scenes = json["scenes"] as? [Object], scenes.indices.contains(scene),
              var roots = scenes[scene]["nodes"] as? [Int] else { throw SurveyError("Missing interior scene.") }
        roots.append(nodes.count)
        nodes.append(["name": "High-resolution exterior", "mesh": meshes.count])
        meshes.append(["name": "Sitefold multi-view surface", "primitives": primitives])
        scenes[scene]["nodes"] = roots
        json["nodes"] = nodes
        json["scenes"] = scenes
        json["meshes"] = meshes
        json["materials"] = materials
        json["accessors"] = accessors
        if !images.isEmpty { json["images"] = images; json["textures"] = textures }
        if total <= splitAt {
            var start = 0
            let offsets: [Int] = lengths.map { size in defer { start += size }; return start }
            json["bufferViews"] = views.map { view -> Object in
                var item = view
                let buffer = (view["buffer"] as? Int) ?? 0
                item["buffer"] = 0
                item["byteOffset"] = offsets[buffer] + ((view["byteOffset"] as? Int) ?? 0)
                return item
            }
            json["buffers"] = [["byteLength": total]]
            var text = try JSONSerialization.data(withJSONObject: json)
            while text.count % 4 != 0 { text.append(32) }
            let length = 28 + text.count + total
            if length <= splitAt {
                let header: [UInt32] = [0x46546C67, 2, UInt32(length), UInt32(text.count), 0x4E4F534A]
                try header.withUnsafeBytes { try Data($0).write(to: output) }
                let destination = try FileHandle(forWritingTo: output)
                defer { try? destination.close() }
                try destination.seekToEnd()
                try destination.write(contentsOf: text)
                let chunk: [UInt32] = [UInt32(total), 0x004E4942]
                try chunk.withUnsafeBytes { try destination.write(contentsOf: $0) }
                for i in lengths.indices {
                    let source = try FileHandle(forReadingFrom: folder.appendingPathComponent("part-\(i).bin"))
                    defer { try? source.close() }
                    while let bytes = try source.read(upToCount: 1024 * 1024), !bytes.isEmpty {
                        try Task.checkCancellation()
                        try destination.write(contentsOf: bytes)
                    }
                }
                try FileManager.default.removeItem(at: folder)
                return output
            }
        }
        json["bufferViews"] = views
        json["buffers"] = lengths.enumerated().map { ["byteLength": $0.element, "uri": "part-\($0.offset).bin"] as Object }
        try JSONSerialization.data(withJSONObject: json).write(to: folder.appendingPathComponent("Building.gltf"))
        return folder
    }

    static func build(interior: Data, archive: URL, placement: SurveyPlacement,
                      output: URL, splitAt: Int = Int(UInt32.max)) throws -> URL {
        let walls = try WallIndex(placement)
        let manifest = try SurveyArchive.read(archive)
        guard manifest.detail.id == placement.id else { throw SurveyError("Missing detailed model.") }
        let writer = try SurveyExport(interior: interior, folder: output.deletingPathExtension())
        let source = try FileHandle(forReadingFrom: archive.appendingPathComponent("mesh.bin"))
        defer { try? source.close() }
        for part in manifest.parts {
            try Task.checkCancellation()
            try autoreleasepool {
                try writer.append(part, from: source, placement: placement, walls: walls, archive: archive)
            }
        }
        return try writer.finish(output: output, splitAt: min(Int(UInt32.max), splitAt))
    }
}
