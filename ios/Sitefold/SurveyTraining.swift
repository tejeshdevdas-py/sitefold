import CoreGraphics
import Foundation
import ImageIO

enum SurveyTraining {
    static func read(id: UUID, index: Int, edge: Int, folder: URL? = nil) throws -> String {
        let directory = try folder ?? SurveyArchive.directory(for: id)
        guard let manifest = try? SurveyArchive.read(directory), manifest.detail.id == id,
              let views = manifest.training, (3...400).contains(views.count) else {
            throw SurveyError("Reconstruct these photos in the current app to save their camera calibration on this device.")
        }
        let encoder = JSONEncoder()
        if index == -1 {
            return String(decoding: try encoder.encode(views), as: UTF8.self)
        }
        guard views.indices.contains(index), (64...640).contains(edge) else {
            throw SurveyError("Invalid training view.")
        }
        let view = views[index]
        let url = directory.appendingPathComponent("color-\(view.image).jpg")
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: edge,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary),
              max(image.width, image.height) <= edge, min(image.width, image.height) >= 1,
              let color = CGColorSpace(name: CGColorSpace.sRGB),
              let rgba = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                                   bytesPerRow: image.width*4, space: color,
                                   bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue),
              let bytes = rgba.data else {
            throw SurveyError("The training photo is unavailable on this device.")
        }
        rgba.interpolationQuality = .high
        rgba.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let data = withExtendedLifetime(rgba) { Data(bytes: bytes, count: image.width*image.height*4) }
        struct Response: Encodable { let width, height: Int; let rgba: Data }
        return String(decoding: try encoder.encode(Response(width: image.width, height: image.height, rgba: data)), as: UTF8.self)
    }
}
