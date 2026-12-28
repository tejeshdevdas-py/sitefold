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
    let maxWidth, maxHeight: Int
    var bytes: Int
    let created: Date
    var compact: Bool?
    var reprojection: Double?
}

struct SurveyManifest: Codable {
    struct TrainingView: Codable {
        let image, width, height: Int
        let pose: [Float]
    }
    struct Part: Codable {
        let camera, vertices, indices: Int
    }
    let detail: SurveyDetail
    let parts: [Part]
    var training: [TrainingView]? = nil
}

/// One archive per reconstruction. Positions are in camera-solve space so
/// adjusting the measured wall fit never rewrites the detailed mesh.
final class SurveyArchive {
    static let previewLimit = 30 * 1024 * 1024
    private static let previewFile = "preview.json"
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

    // Store exactly the bounded, unaligned editor payload. Never archive
    // source filenames, EXIF, camera inputs or a previous project's fit.
    func savePreview(_ data: Data) throws {
        try Task.checkCancellation()
        guard !data.isEmpty, data.count <= Self.previewLimit else {
            throw SurveyError("The preview could not fit in the editor.")
        }
        try data.write(to: directory.appendingPathComponent(Self.previewFile), options: .atomic)
    }

    static func preview(in folder: URL, id: UUID) throws -> String {
        struct Header: Decodable { let detail: SurveyDetail }
        let url = folder.appendingPathComponent(previewFile)
        let unavailable = SurveyError("This model has no usable alignment preview. Its existing project is unchanged.")
        try Task.checkCancellation()
        guard let manifest = try? read(folder), manifest.detail.id == id,
              FileManager.default.fileExists(atPath: folder.appendingPathComponent("mesh.bin").path),
              let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              (1...previewLimit).contains(size),
              let data = try? Data(contentsOf: url, options: .mappedIfSafe), data.count == size,
              let header = try? JSONDecoder().decode(Header.self, from: data),
              header.detail.id == id, let payload = String(data: data, encoding: .utf8) else {
            throw unavailable
        }
        try Task.checkCancellation()
        return payload
    }

    static func loadPreview(_ id: UUID) async throws -> String {
        try preview(in: directory(for: id), id: id)
    }

    static func saved() -> [SurveyDetail] {
        guard let root = try? library(),
              let files = try? FileManager.default.contentsOfDirectory(at: root,
                includingPropertiesForKeys: nil) else { return [] }
        return files.compactMap { folder -> SurveyDetail? in
            guard let id = UUID(uuidString: folder.lastPathComponent),
                  let data = try? read(folder), data.detail.id == id else { return nil }
            // The payload contains the geometry and texture byte count.
            // Include the additional preview copy in the storage manager.
            var detail = data.detail
            let url = folder.appendingPathComponent(previewFile)
            detail.bytes += (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return detail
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

    func finish(cameras: [SurveyCamera], selected: [Int]? = nil,
                compact: Bool = false, reprojection: Double? = nil) throws -> SurveyDetail {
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
                                  bytes: size, created: Date(), compact: compact, reprojection: reprojection)
        // The archive already owns the rectified JPEGs. Keep their calibration
        // alongside them, never in the portable project or a peer's scan.
        let views = cameras.indices.filter { used.contains($0) }.map { i -> SurveyManifest.TrainingView in
            let c = cameras[i]
            var pose = [c.fx, c.fy, c.cx, c.cy, c.center.x, c.center.y, c.center.z]
            for row in 0..<3 {
                for column in 0..<3 { pose.append(c.rotation[column][row]) }
            }
            return SurveyManifest.TrainingView(image: i, width: c.width, height: c.height, pose: pose)
        }
        try JSONEncoder().encode(SurveyManifest(detail: detail, parts: parts, training: views))
            .write(to: directory.appendingPathComponent("manifest.json"), options: .atomic)
        return detail
    }

    func commit() throws {
        try Task.checkCancellation()
        try FileManager.default.moveItem(at: directory, to: Self.directory(for: id))
    }
}
