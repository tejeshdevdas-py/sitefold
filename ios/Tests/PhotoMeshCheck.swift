import Foundation
import SceneKit
import ImageIO

/// Exercises conversion on a Mac without an AR session or a camera.
@main
struct PhotoMeshCheck {
    struct Result: Decodable {
        let positions, indices, uv: Data
        let atlas: String
        let photos, skipped: Int
        let warnings: [String]
    }

    static func array<T: BitwiseCopyable>(_ data: Data, _ type: T.Type) -> [T] {
        let width = MemoryLayout<T>.size
        precondition(data.count % width == 0)
        return data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> [T] in
            stride(from: 0, to: bytes.count, by: width).map {
                bytes.loadUnaligned(fromByteOffset: $0, as: T.self)
            }
        }
    }

    static func context(_ edge: Int) -> CGContext {
        CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: edge * 4,
                  space: CGColorSpaceCreateDeviceRGB(),
                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    }

    // Intel and ARM implementations of SIMD matrix inversion can differ
    // by a few ULPs. Require agreement within 0.01 mm in the metric scene.
    static func checkPositions(_ actual: [Float], _ expected: [Float]) {
        precondition(actual.count == expected.count)
        for (a, b) in zip(actual, expected) {
            precondition(abs(a - b) < 0.00001, "Unexpected transformed vertices: \(actual)")
        }
    }

    static func paint(red: CGFloat, blue: CGFloat) -> SCNMaterial {
        let canvas = context(32)
        canvas.setFillColor(red: red, green: 0, blue: blue, alpha: 1)
        canvas.fill(CGRect(x: 0, y: 0, width: 32, height: 32))
        let material = SCNMaterial()
        material.diffuse.contents = canvas.makeImage()!
        return material
    }

    static func patch(_ material: SCNMaterial, strip: Bool) -> SCNNode {
        let vertices = SCNGeometrySource(vertices: [
            SCNVector3(0, 0, 0), SCNVector3(1, 0, 0), SCNVector3(0, 2, 0), SCNVector3(1, 2, 0)
        ])
        let coordinates = SCNGeometrySource(textureCoordinates: [
            CGPoint(x: 0, y: 0), CGPoint(x: 1, y: 0), CGPoint(x: 0, y: 1), CGPoint(x: 1, y: 1)
        ])
        let element = strip
            ? SCNGeometryElement(indices: [UInt16(0), 1, 2, 3], primitiveType: .triangleStrip)
            : SCNGeometryElement(indices: [UInt32(0), 1, 2], primitiveType: .triangles)
        let geometry = SCNGeometry(sources: [vertices, coordinates], elements: [element])
        geometry.materials = [material]
        return SCNNode(geometry: geometry)
    }

    static func result(_ scene: SCNScene) throws -> Result {
        let text = try PhotoMesh.convert(scene: scene, photoCount: 18, skipped: 2,
                                         notices: ["Check the eaves.", "/private/photo.heic"])
        precondition(!text.contains("private"))
        let mesh = try JSONDecoder().decode(Result.self, from: Data(text.utf8))
        precondition(mesh.photos == 18 && mesh.skipped == 2 && mesh.warnings == ["Check the eaves."])
        return mesh
    }

    static func texture(_ result: Result) -> CGImage {
        let prefix = "data:image/jpeg;base64,"
        precondition(result.atlas.hasPrefix(prefix))
        let data = Data(base64Encoded: String(result.atlas.dropFirst(prefix.count)))!
        let source = CGImageSourceCreateWithData(data as CFData, nil)!
        return CGImageSourceCreateImageAtIndex(source, 0, nil)!
    }

    #if os(macOS)
    // Exercise the USDZ stored-entry fallback when the importer supplies
    // only a virtual path. Two identically named leaves require a full match.
    static func checkArchive(_ first: Result, _ second: Result) throws {
        let files = FileManager.default
        let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: folder) }
        for (index, mesh) in [first, second].enumerated() {
            let subfolder = folder.appendingPathComponent("texture-\(index)")
            try files.createDirectory(at: subfolder, withIntermediateDirectories: false)
            let data = Data(base64Encoded: String(mesh.atlas.split(separator: ",")[1]))!
            try data.write(to: subfolder.appendingPathComponent("color.jpg"))
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/zip")
        process.currentDirectoryURL = folder
        process.arguments = ["-q", "-0", "textures.zip", "texture-0/color.jpg", "texture-1/color.jpg"]
        try process.run()
        process.waitUntilExit()
        precondition(process.terminationStatus == 0)
        let scene = SCNScene()
        let material = SCNMaterial()
        material.diffuse.contents = "house.usdz[texture-0/color.jpg]"
        scene.rootNode.addChildNode(patch(material, strip: false))
        let text = try PhotoMesh.convert(scene: scene, package: folder.appendingPathComponent("textures.zip"),
                                         photoCount: 6)
        let decoded = try JSONDecoder().decode(Result.self, from: Data(text.utf8))
        precondition(texture(decoded).width == 32)
    }
    #endif

    static func main() throws {
        let scene = SCNScene()
        let parent = SCNNode()
        parent.simdPosition = [2, 3, -4]
        scene.rootNode.addChildNode(parent)
        parent.addChildNode(patch(paint(red: 1, blue: 0), strip: true))
        let one = try result(scene)
        let expected: [Float] = [2, 3, -4, 3, 3, -4, 2, 5, -4, 3, 5, -4]
        checkPositions(array(one.positions, Float.self), expected)
        precondition(array(one.indices, UInt32.self) == [0, 1, 2, 2, 1, 3])
        let uv = array(one.uv, UInt16.self)
        precondition(uv == [0, 65535, 65535, 65535, 0, 0, 0, 0, 65535, 65535, 65535, 0])
        precondition(texture(one).width == 32)

        let other = patch(paint(red: 0, blue: 1), strip: false)
        other.simdScale = [-2, 1, 1]
        other.simdPosition = [2, 0, 0]
        parent.addChildNode(other)
        let two = try result(scene)
        checkPositions(Array(array(two.positions, Float.self)[12..<18]), [4, 3, -4, 2, 3, -4])
        precondition(array(two.indices, UInt32.self) == [0, 1, 2, 2, 1, 3, 4, 6, 5])
        let packed = array(two.uv, UInt16.self)
        precondition(packed.count == 18 && packed[2] < 32768 && packed[12] >= 32768)
        let image = texture(two)
        precondition(image.width <= 4096 && image.height <= 4096)
        let sample = context(2)
        sample.interpolationQuality = .none
        sample.draw(image, in: CGRect(x: 0, y: 0, width: 2, height: 2))
        let pixels = sample.data!.assumingMemoryBound(to: UInt8.self)
        precondition([0, 8].contains { pixels[$0] > 200 && pixels[$0 + 6] > 200 })
        #if os(macOS)
        try checkArchive(one, two)
        if CommandLine.arguments.count > 1 {
            let url = URL(fileURLWithPath: CommandLine.arguments[1])
            let json = try PhotoMesh.convert(url: url, photoCount: 12)
            let box = try JSONDecoder().decode(Result.self, from: Data(json.utf8))
            precondition(array(box.indices, UInt32.self).count == 36)
            precondition(array(box.uv, UInt16.self).count == 72)
            precondition(texture(box).width > 1)
            print("Converted textured USDZ through SceneKit.")
        }
        #endif

        do {
            _ = try PhotoMesh.convert(scene: SCNScene(), photoCount: 12)
            preconditionFailure("Accepted an empty reconstruction")
        } catch PhotoMesh.Failure.model {}
        do {
            _ = try PhotoMesh.convert(scene: scene, photoCount: 7, skipped: 5)
            preconditionFailure("Accepted too few usable views")
        } catch PhotoMesh.Failure.samples {}
        do {
            let blank = SCNScene()
            blank.rootNode.addChildNode(patch(SCNMaterial(), strip: false))
            _ = try result(blank)
            preconditionFailure("Accepted a model with no photographic surface")
        } catch PhotoMesh.Failure.texture {}
        print("Passed transforms, strips, mirrored winding, UV seams, JPEG atlas, notices and rejection checks.")
    }
}
