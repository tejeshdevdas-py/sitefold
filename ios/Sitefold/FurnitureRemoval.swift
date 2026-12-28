import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import Vision

enum FurnitureRemoval {
    private struct Result: Encodable {
        let width, height: Int
        let regions: [Region]
    }

    private struct Region: Encodable {
        let name, kind: String
        let runs: [Int]
    }

    private enum InputError: LocalizedError {
        case invalid

        var errorDescription: String? { "Choose a readable room photo." }
    }

    static func analyze(base64: String) throws -> String {
        guard base64.utf8.count <= 2 * 1024 * 1024,
              let data = Data(base64Encoded: base64),
              let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            throw InputError.invalid
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 640,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              image.width >= 24, image.height >= 24 else {
            throw InputError.invalid
        }
        let scale = min(1, 360.0 / Double(max(image.width, image.height)))
        let width = max(1, Int((Double(image.width) * scale).rounded()))
        let height = max(1, Int((Double(image.height) * scale).rounded()))
        var regions = [Region]()
        if #available(iOS 17.0, *) {
            regions = foreground(image, width: width, height: height)
        }
        regions += openings(image, width: width, height: height)
        let result = Result(width: width, height: height, regions: regions)
        return String(decoding: try JSONEncoder().encode(result), as: UTF8.self)
    }

    @available(iOS 17.0, *)
    private static func foreground(_ image: CGImage, width: Int, height: Int) -> [Region] {
        let request = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        guard (try? handler.perform([request])) != nil, let observation = request.results?.first else {
            return []
        }
        var regions = [Region]()
        for instance in observation.allInstances.prefix(8) {
            guard let buffer = try? observation.generateScaledMaskForImage(
                forInstances: IndexSet(integer: instance), from: handler
            ), let mask = pixels(buffer, width: width, height: height) else { continue }
            let count = mask.reduce(0) { $0 + Int($1) }
            guard count > width * height / 420, count < width * height * 3 / 5,
                  let box = bounds(mask, width: width, height: height) else { continue }
            let label = classify(image, region: box, padding: 0.06)
            let category = label?.kind ?? "unspecified"
            let selection = category == "opening" ? rectangle(box, width: width, height: height) : mask
            let encoded = runs(selection)
            guard encoded.count <= 24_000 else { continue }
            regions.append(Region(name: label?.name ?? "Foreground object", kind: category, runs: encoded))
        }
        return regions
    }

    private static func pixels(_ buffer: CVPixelBuffer, width: Int, height: Int) -> [UInt8]? {
        guard CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
        let format = CVPixelBufferGetPixelFormatType(buffer)
        guard format == kCVPixelFormatType_OneComponent8 || format == kCVPixelFormatType_OneComponent32Float else {
            return nil
        }
        let sourceW = CVPixelBufferGetWidth(buffer), sourceH = CVPixelBufferGetHeight(buffer)
        let rowBytes = CVPixelBufferGetBytesPerRow(buffer)
        var result = [UInt8](repeating: 0, count: width * height)
        for y in 0..<height {
            let sy = min(sourceH - 1, (2 * y + 1) * sourceH / (2 * height))
            let row = base.advanced(by: sy * rowBytes)
            for x in 0..<width {
                let sx = min(sourceW - 1, (2 * x + 1) * sourceW / (2 * width))
                let selected = format == kCVPixelFormatType_OneComponent8
                    ? row.load(fromByteOffset: sx, as: UInt8.self) >= 128
                    : row.load(fromByteOffset: sx * MemoryLayout<Float>.stride, as: Float.self) >= 0.46
                result[y * width + x] = selected ? 1 : 0
            }
        }
        return result
    }

    private static func bounds(_ mask: [UInt8], width: Int, height: Int) -> CGRect? {
        var left = width, right = -1, top = height, bottom = -1
        for i in mask.indices where mask[i] != 0 {
            let x = i % width, y = i / width
            left = min(left, x)
            right = max(right, x)
            top = min(top, y)
            bottom = max(bottom, y)
        }
        guard right >= left, bottom >= top else { return nil }
        return CGRect(x: Double(left) / Double(width), y: Double(top) / Double(height),
                      width: Double(right - left + 1) / Double(width),
                      height: Double(bottom - top + 1) / Double(height))
    }

    private static func rectangle(_ box: CGRect, width: Int, height: Int) -> [UInt8] {
        var result = [UInt8](repeating: 0, count: width * height)
        let left = max(0, Int((box.minX * CGFloat(width)).rounded(.down)) - 1)
        let right = min(width, Int((box.maxX * CGFloat(width)).rounded(.up)) + 1)
        let top = max(0, Int((box.minY * CGFloat(height)).rounded(.down)) - 1)
        let bottom = min(height, Int((box.maxY * CGFloat(height)).rounded(.up)) + 1)
        for y in top..<bottom {
            for x in left..<right { result[y * width + x] = 1 }
        }
        return result
    }

    private static func runs(_ mask: [UInt8]) -> [Int] {
        var output = [Int]()
        var start: Int?
        for i in mask.indices {
            if mask[i] == 1 {
                if start == nil { start = i }
            } else if let first = start {
                output.append(contentsOf: [first, i - first])
                start = nil
            }
        }
        if let start { output.append(contentsOf: [start, mask.count - start]) }
        return output
    }

    private static func openings(_ image: CGImage, width: Int, height: Int) -> [Region] {
        let request = VNDetectRectanglesRequest()
        request.maximumObservations = 6
        request.minimumConfidence = 0.65
        request.minimumSize = 0.12
        request.minimumAspectRatio = 0.27
        request.quadratureTolerance = 23
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        guard (try? handler.perform([request])) != nil else { return [] }
        return (request.results ?? []).compactMap { observation in
            let b = observation.boundingBox
            guard b.width * b.height < 0.5, b.maxY > 0.54 else { return nil }
            let box = CGRect(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height)
            guard let label = classify(image, region: box, padding: 0.10), label.kind == "opening" else {
                return nil
            }
            return Region(name: label.name, kind: label.kind,
                          runs: runs(rectangle(box, width: width, height: height)))
        }
    }

    private static func classify(_ image: CGImage, region: CGRect, padding: CGFloat) -> (name: String, kind: String)? {
        let w = CGFloat(image.width), h = CGFloat(image.height)
        let box = region.insetBy(dx: -region.width * padding, dy: -region.height * padding)
            .intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        let rect = CGRect(x: box.minX * w, y: box.minY * h, width: box.width * w,
                          height: box.height * h).integral
        guard rect.width >= 28, rect.height >= 28, let crop = image.cropping(to: rect) else { return nil }
        let request = VNClassifyImageRequest()
        let handler = VNImageRequestHandler(cgImage: crop, options: [:])
        guard (try? handler.perform([request])) != nil else { return nil }
        let furniture = [
            "chair": "Chair", "armchair": "Armchair", "rocking chair": "Rocking chair",
            "office chair": "Office chair", "recliner": "Recliner", "stool": "Stool",
            "sofa": "Sofa", "couch": "Sofa", "loveseat": "Loveseat", "bed": "Bed",
            "bunk bed": "Bunk bed", "wardrobe": "Wardrobe", "dresser": "Dresser",
            "chest of drawers": "Dresser", "bookcase": "Bookcase", "bookshelf": "Bookcase",
            "table": "Table", "dining table": "Dining table", "desk": "Desk", "coffee table": "Coffee table",
        ]
        let openings = [
            "door": "Door", "doorway": "Doorway", "screen door": "Door", "sliding door": "Sliding door",
            "window": "Window", "bay window": "Bay window", "window screen": "Window",
            "windowpane": "Window", "casement window": "Window",
        ]
        for item in (request.results ?? []).prefix(6) where item.confidence >= 0.28 {
            let labels = item.identifier.lowercased().replacingOccurrences(of: "_", with: " ")
                .split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            for label in labels {
                if let name = openings[label] { return (name, "opening") }
                if item.confidence >= 0.36, let name = furniture[label] { return (name, "furniture") }
            }
        }
        return nil
    }
}
