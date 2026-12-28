import Foundation
import simd

struct SurveyError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

// Only these statistics and the opaque key cross the preview bridge.
struct SurveyDetail: Codable {
    let id: UUID
    let triangles, pixels, views: Int
    let maxWidth, maxHeight, bytes: Int
    let created: Date
}

struct SurveyManifest: Codable {
    struct Part: Codable {
        let camera, vertices, indices: Int
    }
    let detail: SurveyDetail
    let parts: [Part]
}

/// One archive per reconstruction. Positions are in camera-solve space so
/// adjusting the measured wall fit never rewrites the detailed mesh.
final class SurveyArchive {
    let id = UUID()
    let directory: URL
    private let mesh: FileHandle
    private var parts = [SurveyManifest.Part]()
    private(set) var triangles = 0

    static func library() throws -> URL {
        let base = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: true)
        var folder = base.appendingPathComponent("SitefoldSurveys", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try folder.setResourceValues(flags)
        return folder
    }

    static func directory(for id: UUID) throws -> URL {
        try library().appendingPathComponent(id.uuidString, isDirectory: true)
    }

    static func read(_ directory: URL) throws -> SurveyManifest {
        let url = directory.appendingPathComponent("manifest.json")
        return try JSONDecoder().decode(SurveyManifest.self, from: Data(contentsOf: url))
    }

    static func saved() -> [SurveyDetail] {
        guard let root = try? library(),
              let files = try? FileManager.default.contentsOfDirectory(at: root,
                includingPropertiesForKeys: nil) else { return [] }
        return files.compactMap { folder -> SurveyDetail? in
            guard let id = UUID(uuidString: folder.lastPathComponent),
                  let data = try? read(folder), data.detail.id == id else { return nil }
            return data.detail
        }.sorted { $0.created > $1.created }
    }

    init(work: URL) throws {
        directory = work.appendingPathComponent("Master", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        let url = directory.appendingPathComponent("mesh.bin")
        try Data().write(to: url)
        mesh = try FileHandle(forWritingTo: url)
    }

    func image(_ index: Int) -> URL {
        directory.appendingPathComponent("color-\(index).jpg")
    }

    func append(_ patch: SurveyPatch) throws {
        try Task.checkCancellation()
        guard !patch.indices.isEmpty else { return }
        guard patch.indices.count % 3 == 0, patch.uv.count == patch.positions.count,
              patch.indices.allSatisfy({ Int($0) < patch.positions.count }) else {
            throw SurveyError("Invalid surface patch.")
        }
        var vertices = [Float]()
        vertices.reserveCapacity(5 * patch.positions.count)
        for (i, p) in patch.positions.enumerated() {
            let t = patch.uv[i]
            guard p.x.isFinite, p.y.isFinite, p.z.isFinite, t.x.isFinite, t.y.isFinite else {
                throw SurveyError("Non-finite depth in the reconstruction.")
            }
            vertices.append(p.x)
            vertices.append(p.y)
            vertices.append(p.z)
            vertices.append(t.x)
            vertices.append(t.y)
        }
        try vertices.withUnsafeBytes { try mesh.write(contentsOf: $0) }
        try patch.indices.withUnsafeBytes { try mesh.write(contentsOf: $0) }
        parts.append(.init(camera: patch.camera, vertices: patch.positions.count, indices: patch.indices.count))
        triangles += patch.indices.count / 3
    }

    func finish(cameras: [SurveyCamera], selected: [Int]? = nil) throws -> SurveyDetail {
        try mesh.close()
        let originals = (selected ?? Array(cameras.indices)).map { cameras[$0] }
        guard let largest = originals.max(by: { $0.width * $0.height < $1.width * $1.height }),
              triangles > 0 else {
            throw SurveyError("No consistent surface. Include overlapping roof and wall views with visible texture.")
        }
        let used = Set(parts.map(\.camera))
        for index in cameras.indices where !used.contains(index) {
            try? FileManager.default.removeItem(at: image(index))
        }
        let urls = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.fileSizeKey])
        var size = 0
        for url in urls { size += try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0 }
        let detail = SurveyDetail(id: id, triangles: triangles,
                                  pixels: originals.reduce(0) { $0 + $1.width * $1.height },
                                  views: originals.count, maxWidth: largest.width, maxHeight: largest.height,
                                  bytes: size, created: Date())
        try JSONEncoder().encode(SurveyManifest(detail: detail, parts: parts))
            .write(to: directory.appendingPathComponent("manifest.json"), options: .atomic)
        return detail
    }

    func commit() throws {
        try Task.checkCancellation()
        try FileManager.default.moveItem(at: directory, to: Self.directory(for: id))
    }
}
