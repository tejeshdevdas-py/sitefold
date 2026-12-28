import Foundation
import CoreGraphics
import ImageIO
import Metal
import simd

/// Six unchanged 1152 × 900 images from the public synthetic Rowan capture.
/// Known projection matrices isolate dense stereo from iOS-only pose recovery.
/// No depth or surface geometry is supplied to the solver.
@main
struct SurveyRowan {
    static func main() async throws {
        let metal = CommandLine.arguments.contains("--metal")
        if metal && MTLCreateSystemDefaultDevice() == nil {
            print("Metal unavailable. Skipped the second reconstruction.")
            return
        }
        print(metal ? "Metal stereo" : "CPU reference")
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let work = root.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: work) }
        func view(_ file: String, _ t: SIMD3<Float>, _ rows: [SIMD3<Float>]) -> SurveyCamera {
            let r = simd_float3x3(rows: rows)
            return SurveyCamera(url: root.appendingPathComponent("photos/" + file),
                                width: 1152, height: 900, fx: 1310, fy: 1310, cx: 576, cy: 450,
                                center: r.transpose * (-t), rotation: r, near: 11, far: 34)
        }
        let cameras = [
            view("IMG_0001.jpg", [-6.4,3.9795735,25.5201997],
                 [[1,0,0],
                  [0,-0.9998477,0.01745241],
                  [0,-0.01745241,-0.9998477]]),
            view("IMG_0002.jpg", [-4.8506937,3.7816689,27.8425691],
                 [[0.95105652,0,-0.30901699],
                  [0.0141151,-0.99895624,0.0434418],
                  [-0.30869446,-0.04567741,-0.95006384]]),
            view("IMG_0020.jpg", [-7.3228297,4.0694661,24.1425549],
                 [[0.95105652,0,0.30901699],
                  [0.00333322,-0.99994182,-0.01025859],
                  [0.30899902,0.01078652,-0.95100119]]),
            view("IMG_0021.jpg", [-5.87806,0.8506397,28.1678108],
                 [[0.9928826,0,-0.11909716],
                  [0.06434296,-0.84150071,0.5364108],
                  [-0.10022034,-0.54025602,-0.83551141]]),
            view("IMG_0022.jpg", [-4.1275574,-0.1661495,33.3656372],
                 [[0.90748442,0,-0.42008573],
                  [0.23446777,-0.829745,0.50650577],
                  [-0.34856403,-0.55814266,-0.75298067]]),
            view("IMG_0040.jpg", [-7.0531772,2.096225,27.1021796],
                 [[0.98109052,0,0.19354947],
                  [-0.09938609,-0.85809441,0.50378209],
                  [0.16608372,-0.51349195,-0.84186829]]),
        ]
        let json = try await SurveyReconstruction.reconstruct(cameras: cameras, photos: cameras.count,
            warnings: [], work: work, forceCPU: !metal, store: { _ in }) { label, _ in print(label) }
        struct Preview: Decodable {
            let detail: SurveyDetail
            let indices, positions, uv: Data
        }
        let preview = try JSONDecoder().decode(Preview.self, from: Data(json.utf8))
        precondition(preview.detail.pixels == 6 * 1152 * 900)
        precondition(preview.indices.count == preview.uv.count && !preview.positions.isEmpty)
        let folder = work.appendingPathComponent("Master", isDirectory: true)
        let manifest = try SurveyArchive.read(folder)
        // A failed alignment can be retried from the local model alone.
        // The editor receives the same unaligned mesh, with no source path.
        let recovered = try SurveyArchive.preview(in: folder, id: manifest.detail.id)
        precondition(recovered == json && !recovered.contains("IMG_0001.jpg") && !recovered.contains(root.path))
        precondition((try? SurveyArchive.preview(in: folder, id: UUID())) == nil)
        try FileManager.default.removeItem(at: folder.appendingPathComponent("preview.json"))
        precondition((try? SurveyArchive.preview(in: folder, id: manifest.detail.id)) == nil)
        let bytes = try Data(contentsOf: folder.appendingPathComponent("mesh.bin"), options: .mappedIfSafe)
        var pitch = 0, crossGable = 0, dormer = 0, balcony = 0
        var distance = [Float]()
        var offset = 0
        // Probe separate portions of the original surfaces from example.py.
        // Count only reconstructed vertices, never the light display preview.
        bytes.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            for part in manifest.parts {
                for _ in 0..<part.vertices {
                    let x = raw.loadUnaligned(fromByteOffset: offset, as: Float.self)
                    let y = raw.loadUnaligned(fromByteOffset: offset + 4, as: Float.self)
                    let z = raw.loadUnaligned(fromByteOffset: offset + 8, as: Float.self)
                    offset += 20
                    if x > 8.3, x < 12.7, z > 4.3, z < 7.9, y > 5.6 {
                        let gap = abs(y - (5.6 + (8-z)*0.7))
                        distance.append(gap)
                        if gap < 0.12 { pitch += 1 }
                    }
                    if x > 0.2, x < 5, y > 5.8, z > 5, z < 8,
                       y > 5.6 + (8-z)*0.7 + 0.25,
                       abs(y - (8.15 - abs(x-2.62)*2.725/2.8)) < 0.12 { crossGable += 1 }
                    if x > 6, x < 7.8, y > 6.35, y < 7.7, abs(z-7.45) < 0.12 { dormer += 1 }
                    if x > 8.4, x < 12, y > 2.6, y < 3.45, abs(z-9.745) < 0.12 { balcony += 1 }
                }
                offset += part.indices * 4
            }
        }
        precondition(offset == bytes.count)
        for id in Set(manifest.parts.map(\.camera)) {
            let url = folder.appendingPathComponent("color-\(id).jpg")
            let source = CGImageSourceCreateWithURL(url as CFURL, nil)!
            let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
            precondition(image.width == 1152 && image.height == 900)
        }
        distance.sort()
        let median = distance.isEmpty ? Float.infinity : distance[distance.count/2]
        let summary = "Rowan camera test: \(preview.detail.pixels) pixels, \(preview.detail.triangles) detailed triangles, \(preview.indices.count/12) preview triangles. Sample vertices within 12 cm: main roof \(pitch), cross gable \(crossGable), dormer \(dormer), balcony \(balcony). Median pitch gap \(median) m."
        print(summary)
        precondition(preview.detail.triangles > 1000 && pitch > 30 && crossGable > 20
                     && dormer > 20 && balcony > 20 && median < 0.12, summary)
    }
}
