import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum RecognitionMovie {
    enum Failure: LocalizedError {
        case file, duration, coverage, frame

        var errorDescription: String? {
            switch self {
            case .file: return "Choose a local MOV or MP4 video up to 2 GB."
            case .duration: return "Choose a 4–120 second video of one room."
            case .coverage: return "The video has too few clear, different views. Walk slowly with the same lens and keep adjoining views overlapping."
            case .frame: return "Could not save an extracted video frame."
            }
        }
    }

    static func extract(_ url: URL, into directory: URL,
                        update: @escaping @Sendable (Double) async -> Void) async throws -> [URL] {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let file = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard url.isFileURL, ["mov", "mp4"].contains(url.pathExtension.lowercased()),
              file.isRegularFile == true, let size = file.fileSize, size > 0, size <= 2_000_000_000 else {
            throw Failure.file
        }
        let media = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let duration = try await media.load(.duration).seconds
        guard duration.isFinite, (4...120).contains(duration) else { throw Failure.duration }
        let tracks = try await media.loadTracks(withMediaType: .video)
        guard !tracks.isEmpty else { throw Failure.file }
        let generator = AVAssetImageGenerator(asset: media)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1600, height: 1600)
        generator.requestedTimeToleranceBefore = CMTime(seconds: 0.045, preferredTimescale: 600)
        generator.requestedTimeToleranceAfter = CMTime(seconds: 0.045, preferredTimescale: 600)
        defer { generator.cancelAllCGImageGeneration() }

        let wanted = min(40, max(12, Int(duration * 2.4)))
        var urls = [URL]()
        var time: Double = -1
        var signatures = [[Double]]()
        for i in 0..<wanted {
            try Task.checkCancellation()
            for offset in [0.35, 0.70] {
                let seconds = (Double(i)+offset)*duration/Double(wanted)
                let requested = CMTime(seconds: seconds, preferredTimescale: 600)
                guard let frame = try? await generator.image(at: requested),
                      frame.actualTime.seconds > time+0.07 else { continue }
                try Task.checkCancellation()
                guard let signature = signature(frame.image),
                      !signatures.suffix(4).contains(where: { distance($0, signature) < 0.028 }) else { continue }
                let output = directory.appendingPathComponent(String(format: "movie-%03d.jpg", urls.count))
                try write(frame.image, at: output)
                urls.append(output)
                signatures.append(signature)
                time = frame.actualTime.seconds
                break
            }
            await update(Double(i+1)/Double(wanted))
        }
        try Task.checkCancellation()
        guard urls.count >= 6 else { throw Failure.coverage }
        await update(1)
        return urls
    }

    private static func write(_ image: CGImage, at url: URL) throws {
        guard let output = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Failure.frame }
        CGImageDestinationAddImage(output, image, [kCGImageDestinationLossyCompressionQuality: 0.91] as CFDictionary)
        guard CGImageDestinationFinalize(output) else { throw Failure.frame }
    }

    private static func signature(_ image: CGImage) -> [Double]? {
        let small = 64
        guard min(image.width, image.height) >= 128,
              let imageBuffer = CGContext(data: nil, width: small, height: small, bitsPerComponent: 8,
                                          bytesPerRow: small, space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let data = imageBuffer.data else { return nil }
        return withExtendedLifetime(imageBuffer) {
            imageBuffer.interpolationQuality = .medium
            imageBuffer.draw(image, in: CGRect(x: 0, y: 0, width: small, height: small))
            let pixels = data.assumingMemoryBound(to: UInt8.self)
            var detail = 0.0
            for y in 1..<(small-1) {
                for x in 1..<(small-1) {
                    let i = y*small+x
                    detail += Double(abs(4*Int(pixels[i]) - Int(pixels[i-1]) - Int(pixels[i+1])
                        - Int(pixels[i-small]) - Int(pixels[i+small])))
                }
            }
            guard detail / Double((small-2)*(small-2)) >= 8 else { return nil }
            let scale = 2
            let width = small/scale
            var blocks = [Double](repeating: 0, count: width*width)
            for y in 0..<small {
                for x in 0..<small {
                    blocks[(y/scale)*width+x/scale] += Double(pixels[y*small+x])/Double(scale*scale*255)
                }
            }
            let mean = blocks.reduce(0,+)/Double(blocks.count)
            return blocks.map { $0-mean }
        }
    }

    private static func distance(_ a: [Double], _ b: [Double]) -> Double {
        zip(a,b).reduce(0.0) { $0 + abs($1.0-$1.1) }/Double(a.count)
    }
}
