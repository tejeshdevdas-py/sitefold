import Foundation
import CoreGraphics
import ImageIO
import Metal
import simd

/// Known projection matrices from the public synthetic Rowan capture
/// isolate dense stereo from camera pose recovery. No surface or depth
/// data is supplied to reconstruction or the alignment worker.
@main
struct SurveyRowan {
    static func main() async throws {
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        if CommandLine.arguments.contains("--export") {
            try export(root)
            return
        }
        let metal = CommandLine.arguments.contains("--metal") && MTLCreateSystemDefaultDevice() != nil
        let orbit = CommandLine.arguments.contains("--orbit")
        print(metal ? "Metal stereo" : "CPU reference")
        let work = orbit ? root : root.appendingPathComponent(UUID().uuidString)
        if !orbit { try FileManager.default.createDirectory(at: work, withIntermediateDirectories: false) }
        defer { if !orbit { try? FileManager.default.removeItem(at: work) } }

        // Each record is [translation, row-major world-to-camera rotation].
        let fixture = URL(fileURLWithPath: "ios/Tests/SurveyRowanCameras.json")
        let poses = try JSONDecoder().decode([[Float]].self, from: Data(contentsOf: fixture))
        precondition(poses.count == 40)
        let chosen = orbit ? Array(1...40) : [1, 2, 20, 21, 22, 40]
        let cameras = chosen.map { id -> SurveyCamera in
            let row = poses[id-1]
            func xyz(_ i: Int) -> SIMD3<Float> { SIMD3(row[i], row[i+1], row[i+2]) }
            let r = simd_float3x3(rows: [xyz(3), xyz(6), xyz(9)])
            let file = String(format: "photos/IMG_%04d.jpg", id)
            return SurveyCamera(url: root.appendingPathComponent(file),
                                width: 1152, height: 900, fx: 1310, fy: 1310, cx: 576, cy: 450,
                                center: r.transpose * (-xyz(0)), rotation: r, near: 11, far: 34)
        }
        let json = try await SurveyReconstruction.reconstruct(cameras: cameras, photos: cameras.count,
            warnings: [], work: work, forceCPU: !metal, store: { _ in }) { label, _ in print(label) }
        struct Preview: Decodable {
            let detail: SurveyDetail
            let indices, positions, uv: Data
        }
        let preview = try JSONDecoder().decode(Preview.self, from: Data(json.utf8))
        precondition(preview.detail.pixels == cameras.count * 1152 * 900)
        precondition(preview.indices.count == preview.uv.count && !preview.positions.isEmpty)
        let folder = work.appendingPathComponent("Master", isDirectory: true)
        let manifest = try SurveyArchive.read(folder)
        let training = try SurveyTraining.read(id: manifest.detail.id, index: -1, edge: 160, folder: folder)
        let views = try JSONDecoder().decode([SurveyManifest.TrainingView].self, from: Data(training.utf8))
        precondition(views.count >= 3 && views.allSatisfy { $0.pose.count == 16 })
        let raw = try SurveyTraining.read(id: manifest.detail.id, index: 0, edge: 160, folder: folder)
        struct TrainingFrame: Decodable { let width, height: Int; let rgba: Data }
        let image = try JSONDecoder().decode(TrainingFrame.self, from: Data(raw.utf8))
        precondition(image.width * image.height * 4 == image.rgba.count && image.rgba[3] == 255)
        precondition((try? SurveyTraining.read(id: UUID(), index: 0, edge: 160, folder: folder)) == nil)
        print("Decoded a training target from \(views.count) local calibrated views")
        // A failed alignment can be retried from the local model alone.
        // The editor receives the same unaligned mesh, with no source path.
        let recovered = try SurveyArchive.preview(in: folder, id: manifest.detail.id)
        precondition(recovered == json && !recovered.contains("IMG_0001.jpg") && !recovered.contains(root.path))
        precondition((try? SurveyArchive.preview(in: folder, id: UUID())) == nil)
        if !orbit {
            try FileManager.default.removeItem(at: folder.appendingPathComponent("preview.json"))
            precondition((try? SurveyArchive.preview(in: folder, id: manifest.detail.id)) == nil)
        }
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
        if orbit {
            // Match onDevice.js's 1536-pixel atlas used to score windows and doors.
            let source = CGImageSourceCreateWithURL(work.appendingPathComponent("preview.jpg") as CFURL, nil)!
            let atlas = CGImageSourceCreateImageAtIndex(source, 0, nil)!
            let format = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
            let context = CGContext(data: nil, width: 1536, height: 1536, bitsPerComponent: 8,
                                    bytesPerRow: 6144, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: format)!
            context.draw(atlas, in: CGRect(x: 0, y: 0, width: 1536, height: 1536))
            try Data(bytes: context.data!, count: 1536 * 6144).write(to: work.appendingPathComponent("atlas.rgba"))
        }
    }

    static func export(_ root: URL) throws {
        let placement = try JSONDecoder().decode(SurveyPlacement.self,
            from: Data(contentsOf: root.appendingPathComponent("placement.json")))
        let model = try SurveyExport.build(interior: Data(contentsOf: root.appendingPathComponent("interior.glb")),
            archive: root.appendingPathComponent("Master"), placement: placement,
            output: root.appendingPathComponent("Rowan-Detail.glb"))
        let data = try Data(contentsOf: model, options: .alwaysMapped)
        typealias Object = [String: Any]
        let count = data.withUnsafeBytes { Int($0.loadUnaligned(fromByteOffset: 12, as: UInt32.self)) }
        let json = try JSONSerialization.jsonObject(with: data[20..<(20 + count)]) as! Object
        let nodes = json["nodes"] as! [Object]
        let names = Set(nodes.compactMap { $0["name"] as? String })
        precondition(names.isSuperset(of: ["High-resolution exterior", "Furniture", "Stair flight"]))
        let surfaces = (json["meshes"] as! [Object]).last!["primitives"] as! [Object]
        let accessors = json["accessors"] as! [Object]
        let faces = surfaces.reduce(0) { n, part in
            n + (accessors[part["indices"] as! Int]["count"] as! Int) / 3
        }
        let images = json["images"] as! [Object]
        precondition(faces > 350_000 && images.count >= 20)
        print("Combined GLB: \(faces) exterior triangles, \(images.count) textures, \(data.count) bytes")
    }
}
