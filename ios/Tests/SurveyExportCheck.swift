import Foundation
import simd

@main
struct SurveyExportCheck {
    typealias Object = [String: Any]
    static func interior() throws -> Data {
        let doc: Object = [
            "asset": ["version": "2.0"], "buffers": [["byteLength": 4]],
            "scenes": [["nodes": [0]]], "nodes": [["name": "Interior"]]
        ]
        var json = try JSONSerialization.data(withJSONObject: doc)
        while json.count % 4 != 0 { json.append(32) }
        let header: [UInt32] = [0x46546C67, 2, UInt32(json.count+32), UInt32(json.count), 0x4E4F534A]
        let payload: [UInt32] = [4, 0x004E4942, 0]
        return header.withUnsafeBytes { Data($0) } + json + payload.withUnsafeBytes { Data($0) }
    }

    static func main() throws {
        let work = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: work) }
        let survey = try SurveyArchive(work: work)
        let camera = SurveyCamera(url: work, width: 8064, height: 6048, fx: 5300, fy: 5300,
                                  cx: 4032, cy: 3024, center: .zero, rotation: matrix_identity_float3x3,
                                  near: 1, far: 100)
        let bytes = Data([255, 216, 0, 255, 217])
        for i in 0..<2 {
            try bytes.write(to: survey.image(i))
            let h = Float(i * 3)
            try survey.append(.init(camera: i, positions: [[0,h,0],[1,h,0],[1,h+1,0]],
                                    uv: [[0,0],[1,0],[1,1]], indices: [0,1,2]))
        }
        let detail = try survey.finish(cameras: [camera, camera])
        precondition(detail.triangles == 2 && detail.pixels == 97542144)
        func export(_ name: String, _ include: Bool, _ roof: Bool, _ splitAt: Int) throws -> URL {
            let tx = SurveyPlacement(id: detail.id,
                                     fit: [0,0,-2,1, 0,2,0,0, 2,0,0,2, 0,0,0,1],
                                     adjustment: [1,0,0,0.2, 0,1,0,0, 0,0,1,0, 0,0,0,1],
                                     bounds: [0,0,14,9,5], roof: roof, textures: include)
            return try SurveyExport.build(interior: interior(), archive: survey.directory,
                                          placement: tx, output: work.appendingPathComponent(name + ".glb"),
                                          splitAt: splitAt)
        }
        for textured in [true, false] {
            let output = try export(textured ? "color" : "neutral", textured, textured, Int(UInt32.max))
            let data = try Data(contentsOf: output)
            func word(_ i: Int) -> Int { data.withUnsafeBytes { Int($0.loadUnaligned(fromByteOffset: i, as: UInt32.self)) } }
            let end = 20 + word(12)
            precondition(word(8) == data.count && end + 8 + word(end) == data.count)
            let json = try JSONSerialization.jsonObject(with: data[20..<end]) as! Object
            let nodes = json["nodes"] as! [Object]
            precondition(nodes.count == 2 && nodes[0]["name"] as? String == "Interior")
            let accessors = json["accessors"] as! [Object]
            let point = accessors[0]["min"] as! [Double]
            precondition(abs(point[0] - 1.2) < 0.0001 && point[2] == 2)
            let images = json["images"] as? [Object] ?? []
            precondition(images.count == (textured ? 2 : 0))
            let views = json["bufferViews"] as! [Object]
            for image in images {
                let view = views[image["bufferView"] as! Int]
                let start = end + 8 + (view["byteOffset"] as! Int)
                precondition(data[start..<(start+bytes.count)] == bytes)
            }
            precondition(accessors.count == (textured ? 6 : 2))
            if !textured { precondition(data.range(of: bytes) == nil) }
        }
        let folder = try export("large", true, true, 256)
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: folder.appendingPathComponent("Building.gltf"))) as! Object
        for buffer in json["buffers"] as! [Object] {
            let file = try Data(contentsOf: folder.appendingPathComponent(buffer["uri"] as! String))
            precondition(file.count == buffer["byteLength"] as! Int)
        }
        print("Passed high-resolution archive, transform, roof visibility, opt-in textures, GLB and external glTF.")
    }
}
